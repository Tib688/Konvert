// Everything that touches the system: window, tray icon, Dock progress, notifications,
// dialogs, opening files, clipboard, and the kfile:// address for previews
use crate::core::{output_dir, save_settings, set_setting, setting, APP};
use crate::jobs::active_jobs;
use crate::util::{js_str, mime, IS_MAC};
use serde_json::{json, Value};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::http::{Request, Response, StatusCode};
use tauri::image::Image;
#[cfg(desktop)]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
#[cfg(desktop)]
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
#[cfg(desktop)]
use tauri::window::{ProgressBarState, ProgressBarStatus};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

pub fn app() -> &'static AppHandle {
    APP.get().expect("app")
}
pub fn window() -> Option<WebviewWindow> {
    APP.get().and_then(|a| a.get_webview_window("main"))
}
pub fn show_window() {
    if let Some(w) = window() {
        #[cfg(desktop)]
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}
pub fn window_focused() -> bool {
    window().and_then(|w| w.is_focused().ok()).unwrap_or(false)
}

/* ---------- Dock / taskbar progress ---------- */

#[cfg(mobile)]
pub fn set_progress(_value: Option<f64>) {}
#[cfg(desktop)]
static LAST_PROGRESS: Mutex<Option<i64>> = Mutex::new(Some(-2));
#[cfg(desktop)]
pub fn set_progress(value: Option<f64>) {
    let Some(w) = window() else { return };
    // Only when it changes: the Dock does not like being redrawn ten times a second
    let key = value.map(|v| if v > 0.0 { (v.min(0.99) * 100.0) as i64 } else { -1 });
    {
        let mut last = LAST_PROGRESS.lock().unwrap();
        if *last == key {
            return;
        }
        *last = key;
    }
    let state = match key {
        None => ProgressBarState { status: Some(ProgressBarStatus::None), progress: None },
        Some(-1) => ProgressBarState { status: Some(ProgressBarStatus::Indeterminate), progress: None },
        Some(p) => ProgressBarState { status: Some(ProgressBarStatus::Normal), progress: Some(p as u64) },
    };
    let _ = w.set_progress_bar(state);
}

pub fn notify(title: &str, body: &str) {
    let n = app().notification().builder().title(title).body(body);
    #[cfg(target_os = "android")]
    let n = n.icon("ic_stat_konvert");
    let _ = n.show();
}

/* ---------- Tray icon (menu bar on Mac, notification area on Windows) ---------- */

#[cfg(mobile)]
pub fn create_tray() {}
#[cfg(mobile)]
pub fn destroy_tray() {}
#[cfg(mobile)]
pub fn update_tray() {}
#[cfg(desktop)]
pub use tray::*;
#[cfg(desktop)]
mod tray {
use super::*;
static TRAY: Mutex<Option<TrayIcon>> = Mutex::new(None);

fn tray_status() -> (String, Option<i64>) {
    let act = active_jobs();
    if act.is_empty() {
        return (crate::i18n::t("Rien en cours"), None);
    }
    let run: Vec<f64> = act
        .iter()
        .filter(|j| !["queued", "paused"].contains(&js_str(j.get("status")).as_str()))
        .map(|j| j.get("percent").and_then(|p| p.as_f64()).unwrap_or(0.0))
        .collect();
    let pct = (!run.is_empty()).then(|| (run.iter().sum::<f64>() / run.len() as f64).round() as i64);
    let n = act.len();
    let line = crate::i18n::tasks_line(n, pct);
    (line, pct)
}
fn clipboard_link() -> String {
    let t = app().clipboard().read_text().unwrap_or_default().trim().to_string();
    let ok = (t.starts_with("http://") || t.starts_with("https://")) && !t.contains(char::is_whitespace) && t.len() < 2000;
    if ok { t } else { String::new() }
}
fn tray_menu() -> tauri::Result<Menu<tauri::Wry>> {
    let a = app();
    let (line, _) = tray_status();
    let link = clipboard_link();
    let recording = crate::record::running();
    let dl_label = crate::i18n::t(if link.is_empty() { "Télécharger le lien copié (aucun lien copié)" } else { "Télécharger le lien copié" });
    Menu::with_items(
        a,
        &[
            &MenuItem::with_id(a, "status", line, false, None::<&str>)?,
            &PredefinedMenuItem::separator(a)?,
            &MenuItem::with_id(a, "record", crate::i18n::t(if recording { "Arrêter l’enregistrement" } else { "Enregistrer l’écran" }), true, None::<&str>)?,
            &MenuItem::with_id(a, "open", crate::i18n::t("Ouvrir Konvert"), true, None::<&str>)?,
            &MenuItem::with_id(a, "download", dl_label, !link.is_empty(), None::<&str>)?,
            &MenuItem::with_id(a, "folder", crate::i18n::t("Ouvrir le dossier Konvert"), true, None::<&str>)?,
            &PredefinedMenuItem::separator(a)?,
            &MenuItem::with_id(a, "quit", crate::i18n::t("Quitter Konvert"), true, None::<&str>)?,
        ],
    )
}
pub fn create_tray() {
    if TRAY.lock().unwrap().is_some() || setting("tray") == false {
        return;
    }
    // Mac: 36 pixels for the 18 points of the menu bar, so that it stays sharp on a Retina screen
    let bytes: &[u8] = if IS_MAC { include_bytes!("../../src/tray/trayTemplate@2x.png") } else { include_bytes!("../../src/tray/tray.png") };
    let Ok(icon) = Image::from_bytes(bytes) else { return };
    let Ok(menu) = tray_menu() else { return };
    let builder = TrayIconBuilder::with_id("konvert");
    let builder = if IS_MAC { builder.icon_templated(icon) } else { builder.icon(icon) };
    let built = builder
        .tooltip("Konvert")
        .menu(&menu)
        .show_menu_on_left_click(IS_MAC)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "open" => show_window(),
            "download" => {
                let link = clipboard_link();
                show_window();
                let _ = app.emit("tray:download", link);
            }
            "record" => {
                // Stopping stays out of the way: the window would be in the last seconds of the video
                if !crate::record::running() {
                    show_window();
                }
                let _ = app.emit("tray:record", crate::record::running());
            }
            "folder" => open_output(),
            "quit" => {
                crate::record::leave();
                crate::jobs::kill_all();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|_tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                if !IS_MAC {
                    show_window();
                }
            }
        })
        .build(app());
    if let Ok(t) = built {
        *TRAY.lock().unwrap() = Some(t);
        update_tray();
    }
}
pub fn destroy_tray() {
    if let Some(t) = TRAY.lock().unwrap().take() {
        let _ = t.set_visible(false);
    }
}
static TRAY_LINE: Mutex<String> = Mutex::new(String::new());
pub fn update_tray() {
    let guard = TRAY.lock().unwrap();
    let Some(t) = guard.as_ref() else { return };
    let (line, pct) = tray_status();
    let _ = t.set_tooltip(Some(format!("Konvert · {line}")));
    // Mac: the percentage shows next to the icon while working
    if IS_MAC && crate::record::running() {
        let _ = t.set_title(Some(" REC"));
    } else if IS_MAC {
        let _ = t.set_title(pct.filter(|_| !active_jobs().is_empty()).map(|p| format!(" {p} %")));
    }
    let key = format!("{line}|{}|{}", clipboard_link().is_empty(), crate::record::running());
    let mut last = TRAY_LINE.lock().unwrap();
    if *last != key {
        *last = key;
        if let Ok(m) = tray_menu() {
            let _ = t.set_menu(Some(m));
        }
    }
}

}

/* ---------- Compact mode: small window always in front ---------- */

#[cfg(mobile)]
pub fn compact(_on: bool) -> bool {
    false
}
#[cfg(desktop)]
static NORMAL_BOUNDS: Mutex<Option<(tauri::PhysicalPosition<i32>, tauri::PhysicalSize<u32>)>> = Mutex::new(None);
#[cfg(desktop)]
pub fn compact(on: bool) -> bool {
    let Some(w) = window() else { return false };
    let scale = w.scale_factor().unwrap_or(1.0);
    if on {
        if let (Ok(p), Ok(s)) = (w.outer_position(), w.outer_size()) {
            *NORMAL_BOUNDS.lock().unwrap() = Some((p, s));
        }
        let _ = w.set_min_size(Some(tauri::LogicalSize::new(340.0, 300.0)));
        let size = setting("compactSize");
        let (wd, ht) = (size["width"].as_f64().unwrap_or(380.0), size["height"].as_f64().unwrap_or(540.0));
        let _ = w.set_size(tauri::LogicalSize::new(wd, ht));
        let _ = w.set_always_on_top(true);
    } else {
        if let Ok(s) = w.inner_size() {
            let l = s.to_logical::<f64>(scale);
            set_setting("compactSize", json!({ "width": l.width.round(), "height": l.height.round() }));
            save_settings();
        }
        let _ = w.set_always_on_top(false);
        let _ = w.set_min_size(Some(tauri::LogicalSize::new(720.0, 560.0)));
        if let Some((p, s)) = *NORMAL_BOUNDS.lock().unwrap() {
            let _ = w.set_size(s);
            let _ = w.set_position(p);
        }
    }
    on
}

/// The title bar's own button (Windows): full size, or back to the size before
#[cfg(mobile)]
pub fn toggle_maximize() -> bool {
    false
}
#[cfg(desktop)]
pub fn toggle_maximize() -> bool {
    let Some(w) = window() else { return false };
    let on = maximized();
    let _ = if on { w.unmaximize() } else { w.maximize() };
    !on
}
#[cfg(mobile)]
pub fn maximized() -> bool {
    false
}
#[cfg(desktop)]
pub fn maximized() -> bool {
    window().and_then(|w| w.is_maximized().ok()).unwrap_or(false)
}

/* ---------- Dialogs ---------- */

#[cfg(desktop)]
fn as_path(f: tauri_plugin_dialog::FilePath) -> Option<PathBuf> {
    f.into_path().ok()
}

/* Android: a picked file is a content:// address. It is copied into the app's cache
   under its real name (asked to the Android side), and that copy is converted. */
#[cfg(mobile)]
static FILES: once_cell::sync::OnceCell<tauri::plugin::PluginHandle<tauri::Wry>> = once_cell::sync::OnceCell::new();
#[cfg(mobile)]
pub fn files_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    let b = tauri::plugin::Builder::new("konvert-files");
    #[cfg(target_os = "android")]
    let b = b.setup(|_app, api| {
        if let Ok(h) = api.register_android_plugin("app.konvert.android", "FilesPlugin") {
            let _ = FILES.set(h);
        }
        Ok(())
    });
    b.build()
}
#[cfg(mobile)]
fn as_path(f: tauri_plugin_dialog::FilePath) -> Option<PathBuf> {
    use tauri_plugin_fs::{FsExt, OpenOptions};
    let url = match f {
        tauri_plugin_dialog::FilePath::Path(p) => return Some(p),
        tauri_plugin_dialog::FilePath::Url(u) => u,
    };
    #[derive(serde::Deserialize)]
    struct Name {
        name: String,
    }
    let asked = FILES.get().and_then(|h| h.run_mobile_plugin::<Name>("displayName", json!({ "uri": url.to_string() })).ok()).map(|n| n.name).unwrap_or_default();
    let clean: String = asked.chars().filter(|c| !matches!(c, '/' | '\\' | '\0')).collect();
    let name = if clean.trim().is_empty() || clean.starts_with('.') { format!("fichier-{}", crate::util::now_ms()) } else { clean };
    let dir = app().path().app_cache_dir().ok()?.join("picked").join(crate::util::now_ms().to_string());
    std::fs::create_dir_all(&dir).ok()?;
    let out = dir.join(name);
    let mut opts = OpenOptions::new();
    opts.read(true);
    let mut src = app().fs().open(tauri_plugin_dialog::FilePath::Url(url), opts).ok()?;
    let mut dst = std::fs::File::create(&out).ok()?;
    std::io::copy(&mut src, &mut dst).ok()?;
    Some(out)
}
/// Android: the app icon takes the colour chosen in Konvert, next time the app is left
#[cfg(target_os = "android")]
pub fn app_icon(color: &str) {
    if let Some(h) = FILES.get() {
        let _ = h.run_mobile_plugin::<Value>("icon", json!({ "color": color }));
    }
}
#[cfg(not(target_os = "android"))]
pub fn app_icon(_color: &str) {}
/// Android: the system installs the downloaded .apk, after asking the user
#[cfg(target_os = "android")]
pub fn install_apk(file: &Path) -> Result<(), String> {
    let h = FILES.get().ok_or("Konvert se prépare encore. Réessaie dans quelques secondes.")?;
    h.run_mobile_plugin::<Value>("installApk", json!({ "path": file.to_string_lossy() })).map(|_| ()).map_err(|e| e.to_string())
}

/// Android: while something is in progress, a notification with the progress keeps Konvert
/// running, even with another app in front or the screen off. Waiting tasks count too:
/// the system refuses to start this again from the background.
#[cfg(mobile)]
static SIGNING_IN: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

#[cfg(mobile)]
fn show_work() {
    static LAST: Mutex<Option<(String, i64)>> = Mutex::new(None);
    let mut last = LAST.lock().unwrap();
    // Read under the lock: the latest state always wins
    let jobs: Vec<_> = active_jobs().into_iter().filter(|j| js_str(j.get("status")) != "paused").collect();
    let run: Vec<f64> = jobs.iter().filter(|j| js_str(j.get("status")) != "queued").map(|j| j.get("percent").and_then(|p| p.as_f64()).unwrap_or(0.0)).collect();
    let pct = if run.is_empty() { -1 } else { (run.iter().sum::<f64>() / run.len() as f64).round() as i64 };
    let signing_in = SIGNING_IN.load(std::sync::atomic::Ordering::SeqCst) > 0;
    // Empty text: nothing left to do, the notification goes away
    let text = if !jobs.is_empty() {
        crate::i18n::tasks_line(jobs.len(), (pct >= 0).then_some(pct))
    } else if signing_in {
        crate::i18n::t("Connexion en cours")
    } else {
        String::new()
    };
    let now = (text, pct);
    if last.as_ref() == Some(&now) {
        return;
    }
    if let Some(h) = FILES.get() {
        // No permission question while the sign-in page is opening
        let _ = h.run_mobile_plugin::<Value>("keepWorking", json!({ "text": now.0, "percent": now.1, "ask": !jobs.is_empty() }));
        *last = Some(now);
    }
}

#[cfg(mobile)]
pub fn keep_working() {
    use std::sync::mpsc::{channel, Sender};
    static WORK: once_cell::sync::Lazy<Mutex<Sender<()>>> = once_cell::sync::Lazy::new(|| {
        let (tx, rx) = channel::<()>();
        // One at a time, without slowing the downloads down
        std::thread::spawn(move || {
            while rx.recv().is_ok() {
                while rx.try_recv().is_ok() {}
                show_work();
                std::thread::sleep(std::time::Duration::from_millis(500));
            }
        });
        Mutex::new(tx)
    });
    let _ = WORK.lock().unwrap().send(());
}

/// Kept for as long as someone is signing in with Google or Discord. The browser is in front then,
/// and a phone puts Konvert to sleep behind it: the sign-in page would load forever.
pub struct SignIn;
impl SignIn {
    pub async fn start() -> SignIn {
        #[cfg(mobile)]
        {
            SIGNING_IN.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            // Before the browser opens: Android refuses to start this from the background
            let _ = tokio::task::spawn_blocking(show_work).await;
        }
        SignIn
    }
}
impl Drop for SignIn {
    fn drop(&mut self) {
        #[cfg(mobile)]
        {
            SIGNING_IN.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
            keep_working();
        }
    }
}

/// Phones: no folder to choose, files go to the app's own Konvert folder
#[cfg(mobile)]
pub async fn pick_folder(_start: Option<PathBuf>, _title: Option<&'static str>) -> Option<PathBuf> {
    None
}
#[cfg(desktop)]
pub async fn pick_folder(start: Option<PathBuf>, title: Option<&'static str>) -> Option<PathBuf> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut d = app().dialog().file().set_can_create_directories(true);
        if let Some(s) = start {
            d = d.set_directory(s);
        }
        if let Some(t) = title {
            d = d.set_title(t);
        }
        #[cfg(desktop)]
        if let Some(w) = window() {
            d = d.set_parent(&w);
        }
        d.blocking_pick_folder().and_then(as_path)
    })
    .await
    .ok()
    .flatten()
}
pub async fn pick_files(filters: Vec<(&'static str, Vec<&'static str>)>, many: bool) -> Vec<PathBuf> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut d = app().dialog().file();
        for (name, exts) in &filters {
            d = d.add_filter(*name, exts);
        }
        #[cfg(desktop)]
        if let Some(w) = window() {
            d = d.set_parent(&w);
        }
        if many {
            d.blocking_pick_files().map(|v| v.into_iter().filter_map(as_path).collect()).unwrap_or_default()
        } else {
            d.blocking_pick_file().and_then(as_path).into_iter().collect()
        }
    })
    .await
    .unwrap_or_default()
}
pub async fn save_file(start: PathBuf, filter: (&'static str, Vec<&'static str>)) -> Option<PathBuf> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut d = app().dialog().file().add_filter(filter.0, &filter.1);
        if let Some(dir) = start.parent() {
            d = d.set_directory(dir);
        }
        if let Some(n) = start.file_name() {
            d = d.set_file_name(n.to_string_lossy());
        }
        #[cfg(desktop)]
        if let Some(w) = window() {
            d = d.set_parent(&w);
        }
        d.blocking_save_file().and_then(as_path)
    })
    .await
    .ok()
    .flatten()
}

/* ---------- Opening things ---------- */

const MISSING: &str = "Fichier introuvable : il a peut-être été déplacé ou supprimé.";
pub fn show_item(p: &str) -> Value {
    if p.is_empty() || !Path::new(p).exists() {
        return json!(MISSING);
    }
    let _ = app().opener().reveal_item_in_dir(p);
    json!("")
}
pub fn open_path(p: &str) -> Value {
    if p.is_empty() || !Path::new(p).exists() {
        return json!(MISSING);
    }
    if !crate::guard::may_open(Path::new(p)) {
        return show_item(p);
    }
    match app().opener().open_path(p, None::<&str>) {
        Ok(_) => json!(""),
        Err(e) => json!(e.to_string()),
    }
}
/// The folder does not exist until the first download: created before opening it
pub fn open_output() {
    let d = output_dir();
    let _ = std::fs::create_dir_all(&d);
    let _ = app().opener().open_path(d.to_string_lossy(), None::<&str>);
}
pub fn open_link(url: &str) {
    if url.starts_with("http://") || url.starts_with("https://") {
        let _ = app().opener().open_url(url, None::<&str>);
    }
}
pub fn read_clipboard() -> String {
    app().clipboard().read_text().unwrap_or_default()
}
pub fn write_clipboard(text: &str) {
    let t: String = text.chars().take(2000).collect();
    let _ = app().clipboard().write_text(t);
}

/// Drags a finished file to the desktop, an email, a chat…
pub fn start_drag(p: &str) {
    let abs = crate::core::absolute(Path::new(p));
    if !crate::core::is_known(&abs) || !abs.exists() {
        return;
    }
    #[cfg(desktop)]
    {
    let Some(w) = window() else { return };
    let _ = app().run_on_main_thread(move || {
        let icon = drag::Image::Raw(include_bytes!("../icons/32x32.png").to_vec());
        let _ = drag::start_drag(&w, drag::DragItem::Files(vec![abs]), icon, |_, _| {}, drag::Options::default());
    });
    }
}

/* ---------- kfile:// : previews of the files the app knows, and nothing else ---------- */

pub fn kfile(req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    use base64::Engine;
    let empty = |code: StatusCode| Response::builder().status(code).body(Vec::new()).unwrap();
    let raw = req.uri().path().trim_start_matches('/');
    let Some(path) = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(raw).ok().and_then(|b| String::from_utf8(b).ok()).map(PathBuf::from) else {
        return empty(StatusCode::BAD_REQUEST);
    };
    if !crate::core::is_known(&path) || !path.exists() {
        return empty(StatusCode::NOT_FOUND);
    }
    let Ok(mut f) = std::fs::File::open(&path) else { return empty(StatusCode::NOT_FOUND) };
    let size = f.metadata().map(|m| m.len()).unwrap_or(0);
    let ty = mime(&path);
    // Reading in parts (Range): needed to move around in a video or a sound
    const CHUNK: u64 = 8 * 1024 * 1024;
    let range = req.headers().get("range").and_then(|v| v.to_str().ok()).and_then(|r| {
        let r = r.strip_prefix("bytes=")?;
        let (a, b) = r.split_once('-')?;
        Some((a.trim().parse::<u64>().ok(), b.trim().parse::<u64>().ok()))
    });
    let (start, end, partial) = match range {
        None if size <= 4 * CHUNK => (0, size.saturating_sub(1), false),
        None => (0, CHUNK - 1, true),
        Some((Some(a), b)) => (a, b.unwrap_or(u64::MAX).min(size.saturating_sub(1)).min(a.saturating_add(CHUNK - 1)), true),
        Some((None, Some(n))) => (size.saturating_sub(n.min(CHUNK)), size.saturating_sub(1), true),
        Some((None, None)) => (0, size.saturating_sub(1), false),
    };
    if size > 0 && (start >= size || start > end) {
        return Response::builder().status(StatusCode::RANGE_NOT_SATISFIABLE).header("Content-Range", format!("bytes */{size}")).body(Vec::new()).unwrap();
    }
    let len = if size == 0 { 0 } else { end - start + 1 };
    let mut buf = vec![0u8; len as usize];
    if f.seek(SeekFrom::Start(start)).is_err() || f.read_exact(&mut buf).is_err() {
        return empty(StatusCode::INTERNAL_SERVER_ERROR);
    }
    let mut b = Response::builder()
        .header("Content-Type", ty)
        .header("Content-Length", len.to_string())
        .header("Accept-Ranges", "bytes")
        .header("Access-Control-Allow-Origin", "*");
    b = if partial { b.status(StatusCode::PARTIAL_CONTENT).header("Content-Range", format!("bytes {start}-{end}/{size}")) } else { b.status(StatusCode::OK) };
    b.body(buf).unwrap()
}

/// Windows 11: title bar and thin border in the app's colors instead of the system's.
/// Older versions of Windows do not know these settings and keep their own colors.
#[cfg(windows)]
pub fn dress_window(w: &tauri::WebviewWindow) {
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR};
    let Ok(h) = w.hwnd() else { return };
    // 0x00BBGGRR: --bg-deep, a quiet edge, --text-2
    for (what, color) in [(DWMWA_CAPTION_COLOR, 0x000c_0807u32), (DWMWA_BORDER_COLOR, 0x0032_2823), (DWMWA_TEXT_COLOR, 0x00b7_aba7)] {
        unsafe { DwmSetWindowAttribute(h.0 as _, what as u32, &color as *const u32 as *const _, 4) };
    }
}
