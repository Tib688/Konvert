// Small helpers shared by the whole engine
use serde_json::Value;
use std::collections::HashSet;
use std::io::Write;
use std::path::{Path, PathBuf};

pub const IS_WIN: bool = cfg!(windows);
pub const IS_MAC: bool = cfg!(target_os = "macos");

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Complete write or nothing: a power cut never leaves a half-written file
pub fn write_safe(file: &Path, data: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = PathBuf::from(format!("{}.{}.tmp", file.display(), std::process::id()));
    {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
    }
    std::fs::rename(&tmp, file)
}

/// The same, for a secret: only this person can read the file, from its very first byte
pub fn write_private(file: &Path, data: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = PathBuf::from(format!("{}.{}.tmp", file.display(), std::process::id()));
    let _ = std::fs::remove_file(&tmp);
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    {
        let mut f = o.open(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
    }
    std::fs::rename(&tmp, file)
}

/// Settings for the tests only: ignored by the published app
pub fn dev_env(key: &str) -> Option<String> {
    if cfg!(debug_assertions) { std::env::var(key).ok() } else { None }
}

pub fn read_json(file: &Path) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()
}

/// Keeps a readable name on Mac as on Windows
pub fn clean_name(name: &str) -> String {
    let replaced: String = name
        .chars()
        .map(|c| if "\\/:*?\"<>|".contains(c) || (c as u32) < 0x20 { ' ' } else { c })
        .collect();
    let collapsed = replaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim_start_matches('.');
    trimmed.chars().take(180).collect()
}

pub fn unique_path(dir: &Path, base: &str, ext: &str, taken: &HashSet<PathBuf>) -> PathBuf {
    let mut candidate = dir.join(format!("{base}.{ext}"));
    let mut i = 1;
    while candidate.exists() || taken.contains(&candidate) {
        candidate = dir.join(format!("{base} ({i}).{ext}"));
        i += 1;
    }
    candidate
}

pub fn ext_of(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

pub const IMAGE_EXT: &[&str] = &["jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"];
pub const VIDEO_EXT: &[&str] = &["mp4", "mov", "mkv", "webm", "avi", "m4v", "flv", "wmv", "mpg", "mpeg", "3gp", "ts"];
pub const AUDIO_EXT: &[&str] = &["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus"];

pub fn media_kind(p: &Path) -> Option<&'static str> {
    let e = ext_of(p);
    if IMAGE_EXT.contains(&e.as_str()) {
        Some("image")
    } else if VIDEO_EXT.contains(&e.as_str()) {
        Some("video")
    } else if AUDIO_EXT.contains(&e.as_str()) {
        Some("audio")
    } else {
        None
    }
}

pub fn mime(p: &Path) -> &'static str {
    match ext_of(p).as_str() {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "ogg" | "opus" => "audio/ogg",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        _ => "application/octet-stream",
    }
}

pub fn last_error_line(text: &str) -> String {
    let lines: Vec<&str> = text.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
    let err = lines.iter().rev().find(|l| l.to_lowercase().contains("error")).or(lines.last());
    let line = err.copied().unwrap_or("Erreur inconnue");
    line.trim_start_matches("ERROR:").trim_start().chars().take(400).collect()
}

/// Same rules as JavaScript's String(v) for the values the interface sends
pub fn js_str(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => {
            let f = n.as_f64().unwrap_or(0.0);
            if f.fract() == 0.0 && f.abs() < 1e15 { format!("{}", f as i64) } else { format!("{f}") }
        }
        Some(other) => other.to_string(),
    }
}

/// JavaScript parseInt: leading digits only, None when there are none
pub fn js_int(v: Option<&Value>) -> Option<i64> {
    match v {
        Some(Value::Number(n)) => n.as_f64().map(|f| f.trunc() as i64),
        Some(Value::String(s)) => {
            let t = s.trim_start();
            let (sign, rest) = if let Some(r) = t.strip_prefix('-') { (-1, r) } else { (1, t.strip_prefix('+').unwrap_or(t)) };
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            digits.parse::<i64>().ok().map(|n| n * sign)
        }
        _ => None,
    }
}

/// JavaScript parseFloat
pub fn js_float(v: Option<&Value>) -> Option<f64> {
    match v {
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(s)) => {
            let t = s.trim_start();
            let re = once_cell::sync::Lazy::force(&FLOAT_RE);
            re.find(t).and_then(|m| m.as_str().parse::<f64>().ok())
        }
        _ => None,
    }
}
static FLOAT_RE: once_cell::sync::Lazy<regex::Regex> =
    once_cell::sync::Lazy::new(|| regex::Regex::new(r"^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?").unwrap());

pub fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(false),
        Some(Value::String(s)) => !s.is_empty(),
        _ => true,
    }
}

pub fn s(v: &Value, key: &str) -> String {
    js_str(v.get(key))
}

/// Removes control characters and keeps at most n characters
pub fn clip(v: Option<&Value>, n: usize) -> String {
    js_str(v).chars().filter(|c| (*c as u32) >= 0x20).collect::<String>().trim().chars().take(n).collect()
}
