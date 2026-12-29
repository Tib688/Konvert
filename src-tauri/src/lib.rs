#![cfg_attr(mobile, allow(unused))]
// Konvert: download and convert videos and music. Rust engine (Tauri) behind the same interface.
mod account;
mod admin;
mod backup;
mod cleanup;
mod commands;
mod convert_args;
mod core;
mod extras;
mod formats;
mod guard;
mod i18n;
mod transfer;
mod jobs;
mod links;
mod media;
mod netguard;
mod oauth;
mod record;
mod secret;
mod shell;
mod tools;
mod update;
mod util;

use crate::core::{setting, setting_str, APP, CORE};
use tauri::webview::PageLoadEvent;
use tauri::{Manager, RunEvent, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    update::finish_replace();
    let mut builder = tauri::Builder::default();
    // Only one Konvert window at a time: files dropped on the icon go to the open one.
    // Development tests may run two at once (two accounts talking to each other).
    #[cfg(desktop)]
    if !(cfg!(debug_assertions) && std::env::var("KONVERT_MULTI").is_ok()) {
        builder = builder.plugin(tauri_plugin_single_instance::init(|_app, argv, _cwd| {
            argv.iter().skip(1).for_each(|a| links::open(a));
            media::open_files(argv.into_iter().skip(1).collect());
            shell::show_window();
        }));
    }
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_deep_link::init());
    }
    // Phones: reading files picked in the system picker
    #[cfg(mobile)]
    {
        builder = builder.plugin(shell::files_plugin()).plugin(tauri_plugin_fs::init());
    }
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .register_uri_scheme_protocol("kfile", |_ctx, req| shell::kfile(req))
        .invoke_handler(tauri::generate_handler![commands::call, transfer::send_chunk, transfer::recv_chunk, record::record_chunk])
        .on_page_load(|webview, payload| {
            if payload.event() == PageLoadEvent::Finished {
                let _ = webview.window().show();
                // Development only: runs a test script in the interface
                #[cfg(debug_assertions)]
                if let Ok(f) = std::env::var("KONVERT_TEST_SCRIPT") {
                    if let Ok(js) = std::fs::read_to_string(f) {
                        let _ = webview.eval(&js);
                    }
                }
            }
        })
        .setup(|app| {
            let _ = APP.set(app.handle().clone());
            #[cfg(target_os = "android")]
            secret::take_key();
            // Phones: the app's private folder for its data, the shared Download folder for files
            #[cfg(mobile)]
            {
                if let Ok(d) = app.path().app_data_dir() {
                    std::env::set_var("KONVERT_DATA_DIR", d);
                }
                std::env::set_var("KONVERT_DOWNLOADS", "/storage/emulated/0/Download");
                // Copies of files picked last time are no longer needed
                if let Ok(c) = app.path().app_cache_dir() {
                    let _ = std::fs::remove_dir_all(c.join("picked"));
                }
            }
            once_cell::sync::Lazy::force(&CORE);
            // Started by the browser extension: the link is in the arguments (a Mac sends it as an event)
            #[cfg(desktop)]
            std::env::args().skip(1).for_each(|a| links::open(&a));
            #[cfg(all(windows, feature = "portable"))]
            links::register(app.handle());
            tools::unpack_ffmpeg();
            update::clean();
            // The backup comes first: nothing is cleaned or changed before it
            let startup = commands::auto_backup();
            let updated = startup["updated"] == true;
            *commands::STARTUP_BACKUP.lock().unwrap() = startup;
            shell::create_tray();
            let media_at = setting("mediaBackupAt").as_i64().unwrap_or(0);
            if !setting_str("mediaBackupDir").is_empty() && (updated || util::now_ms() - media_at > 24 * 3600 * 1000) {
                tauri::async_runtime::spawn(async {
                    let _ = commands::run_media_copy().await;
                });
            }
            // Old versions of Konvert → trash (result shown by the interface)
            cleanup::start();
            // Refreshes the tray menu (copied link) from time to time
            tauri::async_runtime::spawn(async {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                    shell::update_tray();
                }
            });
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_title("Konvert");
                #[cfg(windows)]
                shell::dress_window(&w);
            }
            // Android: a link shared to Konvert from another app starts its download
            #[cfg(mobile)]
            tauri::async_runtime::spawn(async {
                let Ok(f) = std::env::var("KONVERT_ANDROID_SHARE") else { return };
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                loop {
                    if let Ok(link) = std::fs::read_to_string(&f) {
                        let _ = std::fs::remove_file(&f);
                        let link = link.trim().to_string();
                        if link.starts_with("http") {
                            // Any app can hand over a link: same rules as konvert:// addresses
                            if netguard::check(&link, false).is_ok() {
                                let _ = tauri::Emitter::emit(shell::app(), "tray:download", link);
                            }
                        } else {
                            // A friend's QR code, checked like every konvert:// address
                            links::open(&link);
                        }
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(700)).await;
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Konvert n’a pas pu démarrer");

    app.run(|handle, event| match event {
        // Mac: closing the window keeps Konvert in the Dock, like before
        RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { api, .. }, .. } if label == "main" => {
            if cfg!(target_os = "macos") {
                api.prevent_close();
                if let Some(w) = handle.get_webview_window("main") {
                    let _ = w.hide();
                }
            } else {
                record::leave();
                jobs::kill_all();
            }
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => shell::show_window(),
        // Mac: file dropped on the Dock icon or « Open with »
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        RunEvent::Opened { urls } => {
            urls.iter().for_each(|u| links::open(u.as_str()));
            let paths = urls.into_iter().filter_map(|u| u.to_file_path().ok()).map(|p| p.to_string_lossy().to_string()).collect();
            media::open_files(paths);
        }
        RunEvent::Exit => jobs::kill_all(),
        _ => {}
    });
}
