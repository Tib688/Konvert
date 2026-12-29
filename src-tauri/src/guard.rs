// What the interface may ask for. The window only shows web code: if one day a flaw let someone
// run their own code there, these checks keep it away from the rest of the computer.
use crate::core::DATA_DIR;
use crate::util::{ext_of, js_str, media_kind};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/* ---------- Settings ---------- */

const SWITCHES: &[&str] = &["notify", "tray", "chatSeen", "tips", "convertNextToSource", "trophiesSeen"];
/// Progress and wardrobe: the engine only stores them, it never acts on them
const SAVED: &[&str] = &[
    "trophies", "kvNew", "chests", "chestItems", "extraSkins", "weekly", "weeklyXp", "weeklyItems", "weeklyWins", "streakItems",
    "seasonal", "konvertoLook", "lookAt", "synced", "seenAnnounce",
];
const SAVED_MAX: usize = 512 * 1024;
const BROWSERS: &[&str] = &["", "chrome", "firefox", "safari", "edge", "brave", "opera", "vivaldi"];
static WORD: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Za-z0-9 .:_-]{0,128}$").unwrap());
static RATE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(\d{1,5}(\.\d)?[KMG]?)?$").unwrap());

/// Folders the person picked in the system's own window
static PICKED: Lazy<Mutex<HashSet<PathBuf>>> = Lazy::new(Default::default);
pub fn picked_folder(p: &Path) {
    PICKED.lock().unwrap().insert(p.to_path_buf());
}

fn setting_ok(key: &str, v: &Value) -> bool {
    match key {
        _ if SWITCHES.contains(&key) => v.is_boolean(),
        _ if SAVED.contains(&key) => v.to_string().len() <= SAVED_MAX,
        "accent" | "lang" | "nameTemplate" | "seenVersion" | "streakSaid" | "saveOwner" => v.as_str().map(|s| WORD.is_match(s)).unwrap_or(v.is_null()),
        "parallel" => matches!(js_str(Some(v)).parse::<u8>(), Ok(1..=8)),
        "rateLimit" => v.as_str().map(|s| RATE.is_match(s)).unwrap_or(false),
        "cookiesBrowser" => v.as_str().map(|s| BROWSERS.contains(&s)).unwrap_or(false),
        "outputDir" => v.as_str().map(|s| PICKED.lock().unwrap().contains(Path::new(s))).unwrap_or(false),
        // Everything else (profile picture, backups, versions…) is only written by the engine
        _ => false,
    }
}
pub fn settings(patch: &Value) -> Map<String, Value> {
    let mut out = Map::new();
    for (k, v) in patch.as_object().into_iter().flatten() {
        if setting_ok(k, v) {
            out.insert(k.clone(), v.clone());
        } else {
            eprintln!("setting refused: {k}");
        }
    }
    out
}

/* ---------- Files ---------- */

/// The profile picture is always a copy kept in Konvert's own folder
pub fn own_avatar(p: &str) -> bool {
    let p = Path::new(p);
    p.parent() == Some(DATA_DIR.as_path()) && p.file_name().map(|n| n.to_string_lossy().starts_with("avatar")).unwrap_or(false)
}
pub fn drop_avatar(p: &str) {
    if own_avatar(p) {
        let _ = std::fs::remove_file(p);
    }
}

/// Files that open in a player, a viewer or a text editor. A program is never started from Konvert.
pub fn may_open(p: &Path) -> bool {
    // The real file behind a link
    let Ok(real) = p.canonicalize() else { return false };
    if !real.is_file() || !p.is_absolute() {
        return false;
    }
    media_kind(&real).is_some() || ["srt", "vtt", "ass", "lrc", "txt", "pdf"].contains(&ext_of(&real).as_str())
}

/// A list that sends ffmpeg to other files (HLS, DASH, concat), whatever its name says.
/// A received "video.mp4" of this kind would show or convert other videos of the computer.
pub fn is_playlist(p: &Path) -> bool {
    use std::io::Read;
    let mut head = Vec::new();
    if std::fs::File::open(p).and_then(|f| f.take(4096).read_to_end(&mut head)).is_err() {
        return false;
    }
    let text = String::from_utf8_lossy(&head).to_lowercase();
    let start = text.trim_start_matches('\u{feff}').trim_start();
    ["#extm3u", "ffconcat"].iter().any(|k| start.starts_with(k)) || (start.starts_with('<') && ["<mpd", "<compositionplaylist", "<smoothstreamingmedia"].iter().any(|k| start.contains(k)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn playlists_under_another_name() {
        let f = std::env::temp_dir().join(format!("konvert-list-{}.mp4", std::process::id()));
        for (body, list) in [("#EXTM3U\nsecret.mp4", true), ("ffconcat version 1.0\nfile secret.mp4", true), ("<?xml version=\"1.0\"?>\n<MPD>", true), ("\0\0\0 ftypisom", false), ("<svg></svg>", false), ("", false)] {
            std::fs::write(&f, body).unwrap();
            assert_eq!(is_playlist(&f), list, "{body}");
        }
        let _ = std::fs::remove_file(&f);
    }

    #[test]
    fn settings_from_the_interface() {
        let ok = settings(&json!({ "notify": false, "parallel": "3", "rateLimit": "500K", "cookiesBrowser": "firefox", "chests": { "opened": 2 }, "lang": "fr" }));
        assert_eq!(ok.len(), 6);
        for bad in [
            json!({ "profileAvatar": "/etc/passwd" }),
            json!({ "outputDir": "/System" }),
            json!({ "cookiesBrowser": "chrome:/tmp/x" }),
            json!({ "rateLimit": "1 --exec x" }),
            json!({ "parallel": 999 }),
            json!({ "notify": "yes" }),
            json!({ "mediaBackupDir": "/tmp" }),
            json!({ "lang": "../../x" }),
            json!({ "synced": "x".repeat(SAVED_MAX + 1) }),
        ] {
            assert!(settings(&bad).is_empty(), "{}", bad.to_string().chars().take(60).collect::<String>());
        }
        picked_folder(Path::new("/tmp/films"));
        assert_eq!(settings(&json!({ "outputDir": "/tmp/films" })).len(), 1);
    }

    #[test]
    fn only_the_own_picture() {
        assert!(own_avatar(&DATA_DIR.join("avatar-1.jpg").to_string_lossy()));
        assert!(!own_avatar("/etc/passwd"));
        assert!(!own_avatar(&DATA_DIR.join("account.bin").to_string_lossy()));
        assert!(!own_avatar(&format!("{}/x/../avatar-1.jpg", DATA_DIR.display())));
    }

    #[test]
    fn programs_are_never_opened() {
        let d = std::env::temp_dir().join(format!("konvert-guard-{}", std::process::id()));
        std::fs::create_dir_all(d.join("Faux.app")).unwrap();
        for f in ["clip.mp4", "outil.exe", "script.sh", "lettre.pdf"] {
            std::fs::write(d.join(f), b"x").unwrap();
        }
        assert!(may_open(&d.join("clip.mp4")) && may_open(&d.join("lettre.pdf")));
        assert!(!may_open(&d.join("outil.exe")) && !may_open(&d.join("script.sh")));
        assert!(!may_open(&d.join("Faux.app")) && !may_open(&d.join("absent.mp4")));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(d.join("script.sh"), d.join("piege.mp4")).unwrap();
            assert!(!may_open(&d.join("piege.mp4")), "a link to a program");
        }
        std::fs::remove_dir_all(&d).unwrap();
    }
}
