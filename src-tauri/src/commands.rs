// One entry point for the interface: call(name, args), same names as Konvert 1.x
use crate::account;
use crate::admin;
use crate::backup;
use crate::core::{self, allow_file, backup_dir, data, emit, file_url, know, save_library, save_settings, set_setting, setting, setting_str, version, CORE, DATA_DIR};
use crate::jobs;
use crate::media;
use crate::shell;
use crate::util::{clip, js_str, now_ms, truthy, write_safe, IS_MAC, IS_WIN};
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

type Res = Result<Value, String>;
fn attempt(r: Res) -> Value {
    r.unwrap_or_else(|e| json!({ "error": e }))
}
fn acc<T>(r: Result<T, account::Fail>) -> Result<T, String> {
    r.map_err(|e| e.message)
}

#[tauri::command]
pub async fn call(name: String, args: Vec<Value>) -> Value {
    let a = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
    let s0 = js_str(args.first());
    match name.as_str() {
        /* ---------- Settings and files ---------- */
        "settings:get" => {
            let mut s = Value::Object(CORE.settings.lock().unwrap().clone());
            s["firstRun"] = json!(CORE.first_run);
            s["appVersion"] = json!(version());
            s
        }
        "settings:set" => settings_set(a(0)),
        "app:icon" => {
            shell::app_icon(&s0);
            Value::Null
        }
        "format:save" => {
            let (ctx, fmt) = (s0, js_str(args.get(1)));
            if crate::formats::get(&fmt).is_some() && (ctx == "dl" || ctx == "cv") {
                let clean = crate::formats::clean(&fmt, &ctx, args.get(2));
                let mut fo = setting("formatOptions").as_object().cloned().unwrap_or_default();
                fo.insert(format!("{ctx}:{fmt}"), Value::Object(clean));
                set_setting("formatOptions", Value::Object(fo));
                save_settings();
            }
            Value::Null
        }
        "dialog:folder" => json!(shell::pick_folder(Some(core::output_dir()), None).await.map(|p| {
            crate::guard::picked_folder(&p);
            p.to_string_lossy().to_string()
        })),
        "dialog:files" => {
            let mut filters = vec![(crate::i18n::ts("Vidéos et audios"), vec!["mp4", "mov", "mkv", "webm", "avi", "m4v", "flv", "wmv", "gif", "mp3", "wav", "m4a", "aac", "flac", "ogg", "opus", "mpg", "mpeg", "3gp", "ts"])];
            if IS_WIN {
                filters.push((crate::i18n::ts("Tous les fichiers"), vec!["*"]));
            }
            let files = shell::pick_files(filters, true).await;
            for f in &files {
                allow_file(f);
            }
            json!(files.iter().map(|f| f.to_string_lossy().to_string()).collect::<Vec<_>>())
        }
        "dialog:subs" => {
            let files = shell::pick_files(vec![(crate::i18n::ts("Sous-titres"), vec!["srt", "vtt", "ass", "ssa"])], false).await;
            json!(files.first().map(|f| f.to_string_lossy().to_string()))
        }
        "clipboard:read" => json!(shell::read_clipboard()),
        "clipboard:write" => {
            shell::write_clipboard(&s0);
            Value::Null
        }
        "shell:showItem" => shell::show_item(&s0),
        "shell:openPath" => shell::open_path(&s0),
        "shell:openOutput" => {
            shell::open_output();
            json!("")
        }
        "link:open" => {
            shell::open_link(&s0);
            Value::Null
        }
        "window:show" => {
            shell::show_window();
            Value::Null
        }
        "window:minimize" => {
            #[cfg(desktop)]
            if let Some(w) = shell::window() {
                let _ = w.minimize();
            }
            Value::Null
        }
        "window:maximize" => json!(shell::toggle_maximize()),
        "window:maximized" => json!(shell::maximized()),
        "window:close" => {
            #[cfg(desktop)]
            if let Some(w) = shell::window() {
                let _ = w.close();
            }
            Value::Null
        }
        "record:options" => crate::record::options().await,
        "record:start" => attempt(crate::record::start(a(0)).await),
        "record:open" => attempt(crate::record::open(&s0)),
        "record:stop" => attempt(crate::record::stop().await),
        "window:compact" => json!(shell::compact(truthy(args.first()))),
        "open-files:ready" => media::open_files_ready(),
        "link:ready" => crate::links::ready(),
        "cleanup:result" => crate::cleanup::result().await,

        /* ---------- Jobs ---------- */
        "download:start" => json!(jobs::start_download(a(0))),
        "convert:start" => json!(jobs::start_convert(a(0))),
        "job:pause" => {
            jobs::pause(&s0);
            Value::Null
        }
        "job:resume" => {
            jobs::resume(&s0);
            Value::Null
        }
        "job:cancel" => {
            jobs::cancel(&s0);
            Value::Null
        }
        "playlist:list" => attempt(jobs::playlist_entries(s0).await),
        "ytdlp:status" => crate::tools::status().await,
        "ytdlp:update" => crate::tools::update().await,

        /* ---------- Media and library ---------- */
        "media:allow" => {
            for p in a(0).as_array().into_iter().flatten() {
                allow_file(Path::new(&js_str(Some(p))));
            }
            Value::Null
        }
        "media:thumb" => media::thumb(&s0).await,
        "media:url" => media::media_url(&s0),
        "media:frame" => media::frame(&s0, crate::util::js_float(args.get(1)).unwrap_or(0.0)).await,
        "media:strip" => media::strip(&s0).await,
        "file:rename" => media::rename(&s0, &js_str(args.get(1))),
        "file:drag" => {
            shell::start_drag(&s0);
            Value::Null
        }
        "library:already" => media::already(&a(0), &js_str(args.get(1))),
        "library:list" => media::library_view(),
        "library:add" => media::library_add(&a(0)),
        "library:fav" => media::library_fav(&s0),
        "library:folder" => media::library_folder(&s0, &a(1), &js_str(args.get(2))),
        "library:remove" => media::library_remove(&s0),
        "stats:get" => {
            let st = setting("myStats");
            if st.is_null() { json!({}) } else { st }
        }
        "stats:bump" => jobs::stats_bump(&s0),
        "stats:add" => jobs::stats_add(&a(0)),
        "save:get" => attempt(acc(account::social::save_get(&setting_str("saveOwner")).await)),
        "save:put" => attempt(acc(account::social::save_put(&setting_str("saveOwner"), &s0, &js_str(args.get(1)), args.get(2).and_then(|v| v.as_str())).await).map(|ok| json!(ok))),
        "konverto:save" => konverto_save(&s0).await,

        /* ---------- Backups ---------- */
        "backup:status" => json!({
            "list": backup::list_backups(&backup_dir()),
            "startup": STARTUP_BACKUP.lock().unwrap().clone(),
            "mediaDir": setting("mediaBackupDir"),
            "mediaAt": setting("mediaBackupAt"),
            "mediaBusy": *MEDIA_BUSY.lock().unwrap(),
        }),
        "backup:now" => attempt(make_backup("manual").map(|id| json!({ "id": id }))),
        "backup:restore" => attempt(backup_restore(&s0).await),
        "backup:export" => attempt(backup_export().await),
        "backup:import" => attempt(backup_import().await),
        "backup:mediaDir" => attempt(backup_media_dir(truthy(args.first())).await),
        "backup:media" => attempt(run_media_copy().await),

        /* ---------- Profile ---------- */
        "profile:get" => profile_view(),
        "profile:save" => profile_save(a(0)).await,
        "profile:pickPhoto" => pick_photo().await,
        "profile:fetchPhoto" => fetch_photo(&s0).await,

        /* ---------- Admin panel ---------- */
        "admin:access" => json!({ "id": admin::device_id(&DATA_DIR), "role": role(), "exp": admin::current(&DATA_DIR) }),
        "admin:activate" => attempt(admin::activate(&DATA_DIR, &s0)),
        "admin:stats" => attempt(async {
            only(&["owner", "admin"])?;
            admin_stats(truthy(args.first())).await
        }.await),
        "admin:list" => attempt(only(&["owner"]).map(|_| admin_list())),
        "admin:grant" => attempt(only(&["owner"]).and_then(|_| admin_grant(&a(0)))),
        "admin:forget" => attempt(only(&["owner"]).map(|_| {
            let list: Vec<Value> = admin::list_admins(&DATA_DIR).into_iter().filter(|x| x["id"] != s0.as_str()).collect();
            admin::save_admins(&DATA_DIR, &list);
            admin_list()
        })),

        /* ---------- Account ---------- */
        "account:status" => account_view(),
        "account:refresh" => attempt(account_refresh().await),
        "account:signUp" => attempt(async {
            let s = acc(account::sign_up(&a(0), &setting_str("profileName")).await)?;
            apply_account_profile(&s["user"]);
            Ok(account_view())
        }.await),
        "account:signIn" => attempt(async {
            let s = acc(account::sign_in(&a(0)).await)?;
            apply_account_profile(&s["user"]);
            Ok(account_view())
        }.await),
        "account:signOut" => {
            account::sign_out();
            account_view()
        }
        "account:google" | "account:discord" => attempt(async {
            let s = acc(if name == "account:google" { account::google().await } else { account::discord().await })?;
            if !s["user"].is_null() && s["needsProfile"] != true {
                apply_account_profile(&s["user"]);
            }
            shell::show_window();
            Ok(account_view())
        }.await),
        "account:cancel" => json!(crate::oauth::cancel()),
        "account:complete" => attempt(async {
            let s = acc(account::complete_profile(&a(0)).await)?;
            apply_account_profile(&s["user"]);
            Ok(account_view())
        }.await),
        "account:reset" => attempt(acc(account::reset_password(&s0).await)),
        "account:pseudo" => attempt(acc(account::check_pseudo_free(&s0).await)),
        "konverto:publish" => attempt(acc(account::publish_look(&a(0)).await).map(|ok| json!({ "ok": ok }))),
        "konverto:face" => attempt(acc(account::social::face(args.first().and_then(|v| v.as_str())).await)),
        "friends:state" => attempt(acc(account::friends_state(truthy(args.first())).await)),
        "friends:add" => attempt(acc(account::friend_add(&s0).await)),
        "friends:accept" => attempt(acc(account::friend_accept(&s0).await).map(|_| json!(true))),
        "friends:decline" | "friends:cancel" | "friends:remove" => attempt(acc(account::friend_drop(name.trim_start_matches("friends:"), &s0).await).map(|_| json!(true))),
        "friends:profile" => attempt(acc(account::social::friend_profile(&s0).await)),
        "friends:people" => attempt(acc(account::social::people(&setting_str("meet")).await)),
        "friends:meet" => attempt(async {
            let on = truthy(args.first());
            // Kept with the account's id: another account on this device has to agree too
            let who = acc(account::social::meet(on).await)?;
            set_setting("meet", json!(who));
            save_settings();
            Ok(json!(true))
        }.await),
        "friends:block" => attempt(acc(account::social::block(&s0, &js_str(args.get(1))).await).map(|_| json!(true))),
        "friends:unblock" => attempt(acc(account::social::unblock(&s0).await).map(|_| json!(true))),
        "chat:list" => attempt(acc(account::social::chat_list(&s0, &js_str(args.get(1)), &js_str(args.get(2)), &js_str(args.get(3))).await)),
        "chat:peek" => attempt(acc(account::social::chat_peek(&s0).await)),
        "chat:swap" => attempt(acc(account::social::chat_swap(&s0, &js_str(args.get(1)), &js_str(args.get(2)), &js_str(args.get(3))).await)),
        "chat:edit" => attempt(acc(account::social::chat_edit(&s0, &js_str(args.get(1)), &js_str(args.get(2))).await)),
        "chat:send" => attempt(acc(account::social::chat_send(&s0, &js_str(args.get(1)), &a(2)).await)),
        "chat:alive" => attempt(acc(account::social::chat_alive(&s0, &js_str(args.get(1))).await)),
        "chat:watch" => attempt(acc(account::social::chat_watch(&s0, &a(1)).await)),
        "watch:find" => media::same_file(&s0, crate::util::js_int(args.get(1)).unwrap_or(0).max(0) as u64),
        "chat:file" => attempt(acc(account::social::chat_file(&s0, &a(1)).await)),
        "chat:get" => {
            let n = |i: usize| crate::util::js_int(args.get(i)).unwrap_or(0).max(0) as u64;
            attempt(acc(account::social::chat_get(&s0, &js_str(args.get(1)), n(2), n(3), truthy(args.get(4))).await))
        }
        "chat:delete" => attempt(acc(account::social::chat_delete(&s0, &js_str(args.get(1)), crate::util::js_int(args.get(2)).unwrap_or(0).max(0) as u64).await).map(|_| json!(true))),
        "chat:react" => attempt(acc(account::social::chat_react(&s0, &js_str(args.get(1)), &js_str(args.get(2))).await).map(|_| json!(true))),
        "group:create" => attempt(acc(account::groups::create(&s0, &a(1)).await)),
        "group:add" => attempt(acc(account::groups::add(&s0, &js_str(args.get(1))).await).map(|_| json!(true))),
        "group:remove" => attempt(acc(account::groups::remove(&s0, &js_str(args.get(1))).await).map(|_| json!(true))),
        "group:rename" => attempt(acc(account::groups::rename(&s0, &js_str(args.get(1))).await).map(|_| json!(true))),
        "group:photo" => attempt(group_photo(&s0, &js_str(args.get(1))).await),
        "group:look" => attempt(acc(account::groups::look(&s0, &js_str(args.get(1))).await).map(|_| json!(true))),
        "group:called" => attempt(acc(account::groups::called(&s0, &js_str(args.get(1))).await)),
        "group:party" => attempt(acc(account::groups::party(&s0, &js_str(args.get(1))).await)),
        "group:album" => attempt(acc(account::groups::album(&s0).await)),
        "discord:news" => attempt(acc(account::social::discord_news(args.first().and_then(|v| v.as_bool())).await)),
        "discord:link" => {
            let r = attempt(acc(account::social::discord_link(&s0).await));
            if s0 == "on" {
                shell::show_window();
            }
            r
        }
        "phone:code" => attempt(async {
            let r = acc(account::social::phone_code().await)?;
            set_setting("phone", r["uid"].clone());
            save_settings();
            Ok(json!({ "code": r["code"] }))
        }.await),
        "phone:off" => {
            set_setting("phone", json!(""));
            save_settings();
            Value::Null
        }
        "remote:list" => attempt(acc(account::social::remote_list(&setting_str("phone")).await)),
        "remote:get" => attempt(acc(account::social::remote_get(&s0).await)),
        "remote:set" => attempt(acc(account::social::remote_set(&s0, &a(1)).await).map(|_| json!(true))),
        "app:notify" => {
            if setting("notify") != false && !shell::window_focused() {
                shell::notify(&s0, &js_str(args.get(1)));
            }
            Value::Null
        }
        "send:pick" => {
            let files = shell::pick_files(vec![(crate::i18n::ts("Tous les fichiers"), vec!["*"])], false).await;
            match files.first() {
                Some(f) => {
                    crate::transfer::picked(f);
                    allow_file(f);
                    crate::transfer::info(&f.to_string_lossy())
                }
                None => Value::Null,
            }
        }
        "send:info" => crate::transfer::info(&s0),
        "send:create" => attempt(acc(account::transfer_create(&s0, &js_str(args.get(1)), crate::util::js_int(args.get(2)).unwrap_or(0), &js_str(args.get(3))).await).map(|id| json!({ "id": id }))),
        "send:get" => attempt(acc(account::transfer_get(&s0).await)),
        "send:answer" => attempt(acc(account::transfer_answer(&s0, &js_str(args.get(1))).await).map(|_| json!(true))),
        "send:delete" => attempt(acc(account::transfer_delete(&s0).await).map(|_| json!(true))),
        "recv:begin" => crate::transfer::begin(&s0, &js_str(args.get(1)), crate::util::js_int(args.get(2)).unwrap_or(0).max(0) as u64, truthy(args.get(3))),
        "recv:end" => crate::transfer::end(&s0, truthy(args.get(1))),
        "announce:get" => account::get_announce().await,
        "announce:set" => attempt(async {
            if role().as_deref() != Some("owner") {
                return Err("Réservé à l’owner".to_string());
            }
            Ok(json!({ "announce": acc(account::set_announce(&s0).await)? }))
        }.await),
        "report:send" => attempt(async {
            let r = a(0);
            let url = js_str(r.get("url"));
            if !(url.starts_with("http://") || url.starts_with("https://")) {
                return Err("Lien invalide".to_string());
            }
            let os = if IS_MAC { "Mac" } else if IS_WIN { "Windows" } else { "Linux" };
            acc(account::send_report(&url, &js_str(r.get("error")), &version(), os).await)?;
            Ok(json!({ "ok": true }))
        }.await),
        "reports:list" => attempt(acc(account::list_reports().await).map(|r| json!({ "reports": r }))),
        "reports:delete" => attempt(acc(account::delete_report(&s0).await).map(|_| json!({ "ok": true }))),

        #[cfg(debug_assertions)]
        "test:log" => {
            println!("TEST|{}", a(0));
            Value::Null
        }
        #[cfg(all(debug_assertions, target_os = "android"))]
        "test:install" => attempt(shell::install_apk(std::path::Path::new(&s0)).map(|_| json!({ "ok": true }))),
        /* ---------- Updates ---------- */
        "app:version" => app_version().await,
        "app:update" => attempt(crate::update::start().await),
        _ => json!({ "error": format!("Action inconnue : {name}") }),
    }
}

/* ---------- Settings ---------- */

fn settings_set(patch: Value) -> Value {
    let patch = crate::guard::settings(&patch);
    CORE.settings.lock().unwrap().extend(patch.clone());
    save_settings();
    if let Some(t) = patch.get("tray") {
        if truthy(Some(t)) { shell::create_tray() } else { shell::destroy_tray() }
    }
    Value::Object(CORE.settings.lock().unwrap().clone())
}

/// Saves the « Mon Konverto » picture
async fn konverto_save(data_url: &str) -> Value {
    use base64::Engine;
    let Some(b64) = data_url.strip_prefix("data:image/png;base64,") else { return json!({ "error": "Image invalide" }) };
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64) else { return json!({ "error": "Image invalide" }) };
    let start = dirs::picture_dir().unwrap_or_else(core::downloads_dir).join(crate::i18n::t("Mon Konverto.png"));
    let Some(path) = shell::save_file(start, ("Image PNG", vec!["png"])).await else { return json!({ "canceled": true }) };
    if let Err(e) = std::fs::write(&path, bytes) {
        return json!({ "error": e.to_string() });
    }
    shell::show_item(&path.to_string_lossy());
    json!({ "path": path.to_string_lossy() })
}

/* ---------- Backups ---------- */

pub static STARTUP_BACKUP: Lazy<Mutex<Value>> = Lazy::new(|| Mutex::new(json!({ "updated": false })));
static MEDIA_BUSY: Mutex<bool> = Mutex::new(false);

fn make_backup_as(reason: &str, ver: &str) -> Result<Option<String>, String> {
    let s = CORE.settings.lock().unwrap().clone();
    let l = CORE.library.lock().unwrap().clone();
    backup::create_backup(&backup_dir(), &s, &l, ver, reason)
}
fn make_backup(reason: &str) -> Result<Option<String>, String> {
    make_backup_as(reason, &version())
}
fn packed(reason: &str) -> String {
    let s = CORE.settings.lock().unwrap().clone();
    let l = CORE.library.lock().unwrap().clone();
    backup::pack(&s, &l, &version(), reason)
}

/// At launch, before everything else: a copy for each new version, then one a day
pub fn auto_backup() -> Value {
    let now = version();
    let last_version = setting_str("lastVersion");
    let is_new = last_version != now;
    let used = core::settings_file().exists() || !CORE.library.lock().unwrap().is_empty();
    let mut made = false;
    if used {
        if is_new {
            made = make_backup_as("update", if last_version.is_empty() { "précédente" } else { &last_version }).ok().flatten().is_some();
        } else {
            let last = backup::list_backups(&backup_dir()).into_iter().next();
            if last.map(|b| now_ms() - b["createdAt"].as_i64().unwrap_or(0) > 24 * 3600 * 1000).unwrap_or(true) {
                let _ = make_backup("daily");
            }
        }
    }
    if is_new {
        set_setting("lastVersion", json!(now));
        save_settings();
    }
    json!({ "updated": made, "version": now })
}

/// Copies the videos and sounds into the chosen folder (external drive, USB key, iCloud…)
pub async fn run_media_copy() -> Res {
    {
        let mut busy = MEDIA_BUSY.lock().unwrap();
        if *busy {
            return Err("Une copie est déjà en cours".into());
        }
        *busy = true;
    }
    let dir = PathBuf::from(setting_str("mediaBackupDir"));
    let json = packed("manual");
    let lib = CORE.library.lock().unwrap().clone();
    let r = tauri::async_runtime::spawn_blocking(move || {
        // The chosen folder must already exist: if it is gone, the drive is probably unplugged
        if dir.as_os_str().is_empty() || !dir.exists() {
            return Err("Dossier de sauvegarde introuvable. Le disque est peut-être débranché.".to_string());
        }
        backup::copy_media(&dir, &lib, &json, |p| emit("backup", p))
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    *MEDIA_BUSY.lock().unwrap() = false;
    if r.is_ok() {
        set_setting("mediaBackupAt", json!(now_ms()));
        save_settings();
    }
    r
}

async fn apply_backup(data: backup::BackupData, media_dir: Option<PathBuf>) -> Res {
    make_backup("restore")?; // to be able to go back
    let mut patch = data.settings.clone();
    if let Some(d) = patch.get("outputDir").and_then(|d| d.as_str()) {
        if std::fs::create_dir_all(d).is_err() {
            patch.remove("outputDir"); // another computer
        }
    }
    let old_avatar = setting_str("profileAvatar");
    let new_avatar = data.avatar.as_ref().map(|a| core::write_avatar(a).to_string_lossy().to_string()).unwrap_or_default();
    {
        let mut s = CORE.settings.lock().unwrap();
        for (k, v) in patch {
            s.insert(k, v);
        }
        s.insert("profileAvatar".into(), json!(new_avatar));
    }
    if old_avatar != new_avatar {
        crate::guard::drop_avatar(&old_avatar);
    }
    let missing_now = data.library.iter().filter(|it| !Path::new(it["file"].as_str().unwrap_or("")).exists()).count() as i64;
    let (lib, recovered, missing) = match media_dir.filter(|d| d.exists()) {
        Some(d) => {
            let (lib, out) = (data.library.clone(), core::output_dir());
            tauri::async_runtime::spawn_blocking(move || backup::recover_media(&d, &lib, &out)).await.map_err(|e| e.to_string())?
        }
        None => (data.library.clone(), 0, missing_now),
    };
    for it in &lib {
        allow_file(Path::new(it["file"].as_str().unwrap_or("")));
    }
    let n = lib.len();
    *CORE.library.lock().unwrap() = lib;
    save_settings();
    save_library();
    Ok(json!({ "ok": true, "items": n, "recovered": recovered, "missing": missing }))
}
async fn backup_restore(id: &str) -> Res {
    if !backup::list_backups(&backup_dir()).iter().any(|b| b["id"] == id) {
        return Err("Sauvegarde introuvable".into());
    }
    let data = backup::read_backup(&backup_dir().join(id))?;
    let media = setting_str("mediaBackupDir");
    apply_backup(data, (!media.is_empty()).then(|| PathBuf::from(media))).await
}
async fn backup_export() -> Res {
    let start = dirs::document_dir().unwrap_or_else(core::downloads_dir).join(crate::i18n::t("Sauvegarde Konvert.json"));
    let Some(path) = shell::save_file(start, ("Sauvegarde Konvert", vec!["json"])).await else { return Ok(Value::Null) };
    write_safe(&path, packed("export").as_bytes()).map_err(|e| e.to_string())?;
    Ok(json!({ "file": path.to_string_lossy() }))
}
async fn backup_import() -> Res {
    let Some(path) = shell::pick_files(vec![("Sauvegarde Konvert", vec!["json"])], false).await.into_iter().next() else { return Ok(Value::Null) };
    // A file taken from a full backup folder also lets the videos be found again
    let data = backup::read_backup(&path)?;
    apply_backup(data, path.parent().map(Path::to_path_buf)).await
}
async fn backup_media_dir(off: bool) -> Res {
    if off {
        set_setting("mediaBackupDir", json!(""));
        save_settings();
        return Ok(json!({ "dir": "" }));
    }
    let Some(picked) = shell::pick_folder(None, Some("Sauvegarder ici")).await else { return Ok(Value::Null) };
    // Always a folder of our own, so nothing gets mixed with the files already there
    let dir = if picked.file_name().map(|n| n == "Sauvegarde Konvert").unwrap_or(false) { picked } else { picked.join("Sauvegarde Konvert") };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    set_setting("mediaBackupDir", json!(dir.to_string_lossy()));
    set_setting("mediaBackupAt", json!(0));
    save_settings();
    Ok(json!({ "dir": dir.to_string_lossy() }))
}

/* ---------- Profile: picture cropped to a 400×400 square in the app's folder ---------- */

static PENDING_AVATARS: Lazy<Mutex<HashSet<String>>> = Lazy::new(Default::default);

pub fn role() -> Option<String> {
    // The online account's role first, then the old signed badge and this computer's admin keys
    if let Some(r) = account::account_role() {
        return Some(r);
    }
    if admin::read_badge(&data("badge.json")).is_some() {
        return Some("owner".into());
    }
    admin::current(&DATA_DIR).map(|_| "admin".into())
}
fn only(roles: &[&str]) -> Result<(), String> {
    if role().map(|r| roles.contains(&r.as_str())).unwrap_or(false) { Ok(()) } else { Err("Réservé au panneau admin".into()) }
}

pub fn profile_view() -> Value {
    let a = setting_str("profileAvatar");
    let ok = crate::guard::own_avatar(&a) && Path::new(&a).exists();
    if ok {
        know(Path::new(&a));
    }
    json!({
        "name": setting("profileName"), "handle": setting("profileHandle"), "bio": setting("profileBio"),
        "avatar": if ok { json!(file_url(Path::new(&a))) } else { Value::Null }, "role": role(), "extras": account::account_extras(),
    })
}
fn avatar_data(f: &str) -> String {
    use base64::Engine;
    if !crate::guard::own_avatar(f) {
        return String::new();
    }
    std::fs::read(f).map(|b| format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(b))).unwrap_or_default()
}

async fn profile_save(p: Value) -> Value {
    let before = (setting_str("profileName"), setting_str("profileHandle"), setting_str("profileBio"), setting_str("profileAvatar"));
    let handle: String = clip(p.get("handle"), 24).to_lowercase().chars().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '.' || *c == '_').collect();
    let (name, bio) = (clip(p.get("name"), 30), clip(p.get("bio"), 80));
    let picked = p.get("avatar").and_then(|a| a.as_str()).filter(|a| PENDING_AVATARS.lock().unwrap().contains(*a)).map(String::from);
    let removed = p.get("avatar").map(|a| a.is_null()).unwrap_or(false);
    // Signed in: the account goes first (the pseudo must be free); without Internet it is sent later
    if !account::status()["user"].is_null() {
        let avatar = if removed { Some(String::new()) } else { picked.as_ref().map(|a| avatar_data(a)) };
        match account::save_profile(&handle, &name, &bio, avatar).await {
            Ok(s) => {
                set_setting("profileAvatarSig", json!(hex::encode(Sha1::digest(js_str(s["user"].get("avatar")).as_bytes()))));
                set_setting("accountDirty", json!(false));
            }
            Err(e) if e.code == "OFFLINE" => set_setting("accountDirty", json!(true)),
            Err(e) => {
                let mut v = profile_view();
                v["error"] = json!(e.message);
                return v;
            }
        }
    }
    set_setting("profileName", json!(name));
    set_setting("profileHandle", json!(handle));
    set_setting("profileBio", json!(bio));
    let current = setting_str("profileAvatar");
    if removed && !current.is_empty() {
        crate::guard::drop_avatar(&current);
        set_setting("profileAvatar", json!(""));
    } else if let Some(a) = picked {
        if current != a {
            crate::guard::drop_avatar(&current);
        }
        set_setting("profileAvatar", json!(a));
    }
    save_settings();
    // The pseudo and picture are copied right away, without waiting for the daily backup
    let after = (setting_str("profileName"), setting_str("profileHandle"), setting_str("profileBio"), setting_str("profileAvatar"));
    let mut saved = true;
    if before != after {
        saved = make_backup("profile").is_ok();
    }
    let mut v = profile_view();
    v["saved"] = json!(saved);
    v
}

fn new_avatar_path() -> PathBuf {
    data(&format!("avatar-{}.jpg", now_ms()))
}
/// Choosing a picture: returns a preview, saved only with « Enregistrer »
async fn pick_photo() -> Value {
    let Some(src) = shell::pick_files(vec![("Images", vec!["jpg", "jpeg", "png", "webp", "gif", "heic", "bmp", "avif"])], false).await.into_iter().next() else {
        return Value::Null;
    };
    let out = new_avatar_path();
    if !crate::tools::crop_avatar(&src, &out, 400).await {
        return json!({ "error": "Cette image ne peut pas être utilisée" });
    }
    PENDING_AVATARS.lock().unwrap().insert(out.to_string_lossy().to_string());
    know(&out);
    json!({ "path": out.to_string_lossy(), "url": file_url(&out) })
}
/// A group's picture, from the one just picked (empty: none). Small: every member reads it with the group.
async fn group_photo(id: &str, picked: &str) -> Res {
    let mut photo = String::new();
    if !picked.is_empty() {
        if !PENDING_AVATARS.lock().unwrap().contains(picked) {
            return Err("Cette image ne peut pas être utilisée".into());
        }
        let small = data(&format!("group-{}.jpg", now_ms()));
        let ok = crate::tools::crop_avatar(Path::new(picked), &small, 192).await;
        photo = if ok { avatar_data(&small.to_string_lossy()) } else { String::new() };
        let _ = std::fs::remove_file(&small);
        if photo.is_empty() {
            return Err("Cette image ne peut pas être utilisée".into());
        }
    }
    acc(account::groups::photo(id, &photo).await)?;
    Ok(json!({ "photo": photo }))
}
/// The Google or Discord account's picture, offered as profile picture
async fn fetch_photo(url: &str) -> Value {
    let Ok(u) = url::Url::parse(url) else { return Value::Null };
    let host = u.host_str().unwrap_or("");
    let allowed = ["googleusercontent.com", "discordapp.com"].iter().any(|d| host == *d || host.ends_with(&format!(".{d}")));
    if u.scheme() != "https" || !allowed {
        return Value::Null;
    }
    let Ok(res) = account::client().get(u).timeout(Duration::from_secs(10)).send().await else { return Value::Null };
    if !res.status().is_success() {
        return Value::Null;
    }
    let Ok(bytes) = res.bytes().await else { return Value::Null };
    let src = std::env::temp_dir().join(format!("konvert-photo-{}", now_ms()));
    if std::fs::write(&src, &bytes).is_err() {
        return Value::Null;
    }
    let out = new_avatar_path();
    let ok = crate::tools::crop_avatar(&src, &out, 400).await;
    let _ = std::fs::remove_file(&src);
    if !ok {
        return Value::Null;
    }
    PENDING_AVATARS.lock().unwrap().insert(out.to_string_lossy().to_string());
    know(&out);
    json!({ "path": out.to_string_lossy(), "url": file_url(&out) })
}

/* ---------- Account ---------- */

/// The account's profile becomes the app's profile on this device
fn apply_account_profile(p: &Value) {
    if p.is_null() {
        return;
    }
    let pseudo = js_str(p.get("pseudo"));
    let name = { let n = js_str(p.get("name")); if n.is_empty() { pseudo.clone() } else { n } };
    set_setting("profileName", json!(name));
    set_setting("profileHandle", json!(pseudo));
    set_setting("profileBio", json!(js_str(p.get("bio"))));
    let avatar = js_str(p.get("avatar"));
    let sig = hex::encode(Sha1::digest(avatar.as_bytes()));
    if sig != setting_str("profileAvatarSig") {
        let cur = setting_str("profileAvatar");
        crate::guard::drop_avatar(&cur);
        use base64::Engine;
        let decoded = avatar.split_once(";base64,").filter(|(h, _)| h.starts_with("data:image/")).and_then(|(_, b)| base64::engine::general_purpose::STANDARD.decode(b).ok());
        let path = decoded.map(|b| core::write_avatar(&b).to_string_lossy().to_string()).unwrap_or_default();
        set_setting("profileAvatar", json!(path));
        set_setting("profileAvatarSig", json!(sig));
    }
    save_settings();
}
fn account_view() -> Value {
    let mut s = account::status();
    s["profile"] = profile_view();
    s
}
async fn account_refresh() -> Res {
    let s = account::refresh().await;
    if !s["user"].is_null() && truthy(Some(&setting("accountDirty"))) {
        // Profile changed without Internet: sent now
        let r = account::save_profile(&setting_str("profileHandle"), &setting_str("profileName"), &setting_str("profileBio"), Some(avatar_data(&setting_str("profileAvatar")))).await;
        if r.is_ok() {
            set_setting("accountDirty", json!(false));
            save_settings();
        }
    } else if !s["user"].is_null() {
        apply_account_profile(&s["user"]);
    }
    Ok(account_view())
}

/* ---------- Admin ---------- */

fn admin_list() -> Value {
    json!({ "canGrant": admin::owner_key(&DATA_DIR).is_some(), "list": admin::list_admins(&DATA_DIR) })
}
fn admin_grant(o: &Value) -> Res {
    let name = clip(o.get("name"), 30);
    if name.is_empty() {
        return Err("Donne un nom à cet admin".into());
    }
    let days = crate::util::js_float(o.get("days")).unwrap_or(0.0) as i64;
    let g = admin::grant(&DATA_DIR, &js_str(o.get("id")), days)?;
    let mut list: Vec<Value> = vec![json!({ "name": name, "id": g["id"], "exp": g["exp"], "code": g["code"] })];
    list.extend(admin::list_admins(&DATA_DIR).into_iter().filter(|a| a["id"] != g["id"]));
    admin::save_admins(&DATA_DIR, &list);
    let mut v = admin_list();
    v["code"] = g["code"].clone();
    Ok(v)
}
static STATS_CACHE: Lazy<Mutex<Option<Value>>> = Lazy::new(Default::default);
async fn admin_stats(force: bool) -> Res {
    if !force {
        if let Some(c) = STATS_CACHE.lock().unwrap().clone() {
            if now_ms() - c["at"].as_i64().unwrap_or(0) < 5 * 60 * 1000 {
                return Ok(c);
            }
        }
    }
    let res = account::client()
        .get("https://api.github.com/repos/Tib688/Konvert/releases?per_page=100")
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|_| "Impossible de charger les statistiques. Regarde ta connexion internet.".to_string())?;
    if !res.status().is_success() {
        return Err("GitHub ne répond pas pour le moment. Réessaie dans quelques minutes.".into());
    }
    let releases: Value = res.json().await.map_err(|e| e.to_string())?;
    let mut st = admin::stats(&releases);
    st["at"] = json!(now_ms());
    *STATS_CACHE.lock().unwrap() = Some(st.clone());
    Ok(st)
}

/* ---------- Installed version, and latest published version (no answer: nothing said) ---------- */

pub async fn latest_version() -> Option<String> {
    let c = account::client();
    if let Ok(res) = c.get("https://api.github.com/repos/Tib688/Konvert/releases/latest").timeout(Duration::from_secs(8)).send().await {
        if res.status().is_success() {
            if let Ok(j) = res.json::<Value>().await {
                let tag = js_str(j.get("tag_name"));
                let t = tag.trim_start_matches('v');
                if t.split('.').take(2).count() == 2 && t.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false) {
                    return Some(t.to_string());
                }
            }
        }
    }
    // The API limits requests per connection: the public page always answers
    let res = c.head("https://github.com/Tib688/Konvert/releases/latest").timeout(Duration::from_secs(8)).send().await.ok()?;
    let final_url = res.url().to_string();
    let tag = final_url.rsplit("/tag/").next().filter(|_| final_url.contains("/tag/"))?;
    let t = tag.trim_start_matches('v');
    t.chars().next().filter(|c| c.is_ascii_digit()).map(|_| t.to_string())
}
/// A version comes out a few minutes before its files: only announced if this computer's is online
async fn is_downloadable(v: &str) -> bool {
    match account::client().head(crate::update::asset_url(v)).timeout(Duration::from_secs(8)).send().await {
        Ok(r) => r.status().as_u16() != 404,
        Err(_) => true, // when in doubt, better to tell
    }
}
async fn app_version() -> Value {
    let current = version();
    let mut latest = latest_version().await;
    let mut newer = latest.as_deref().map(|l| admin::is_newer(l, &current)).unwrap_or(false);
    if newer && !is_downloadable(latest.as_deref().unwrap()).await {
        latest = Some(current.clone());
        newer = false;
    }
    if newer {
        // Only one notification per version, not to insist
        let l = latest.clone().unwrap();
        if setting("notify") != false && setting_str("lastNotified") != l {
            set_setting("lastNotified", json!(l));
            save_settings();
            shell::notify(&crate::i18n::t("Nouvelle mise à jour disponible"), &crate::i18n::new_version(&l));
        }
    }
    json!({ "current": current, "latest": latest, "newer": newer })
}

