// Downloads (yt-dlp) and conversions (ffmpeg): queue, progress, pause, cancel
use crate::convert_args::{build_convert_args, duration_of};
use crate::core::{allow_file, emit, output_dir, save_settings, set_setting, setting, setting_str};
use crate::formats;
use crate::tools::{self, ffmpeg, js_runtime_args, kill_tree, ytdlp_command};
use crate::util::{clean_name, js_int, js_str, last_error_line, media_kind, now_ms, s, truthy, unique_path};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::sync::oneshot;

#[derive(Default)]
struct Ctl {
    pid: Option<u32>,
    paused: bool,
    cancelled: bool,
}

static COUNTER: AtomicU64 = AtomicU64::new(0);
static JOBS: Lazy<Mutex<HashMap<String, Ctl>>> = Lazy::new(Default::default);
static CANCELLED_EARLY: Lazy<Mutex<HashSet<String>>> = Lazy::new(Default::default);
static RESUMERS: Lazy<Mutex<HashMap<String, oneshot::Sender<bool>>>> = Lazy::new(Default::default);
static RUNNING: Lazy<Mutex<usize>> = Lazy::new(|| Mutex::new(0));
type Queue = VecDeque<(String, oneshot::Sender<()>)>;
static WAITING: Lazy<Mutex<Queue>> = Lazy::new(Default::default);
static RESERVED: Lazy<Mutex<HashSet<PathBuf>>> = Lazy::new(Default::default);
/// id -> what is known about each job (for the tray, the Dock and the stats)
pub static JOB_INFO: Lazy<Mutex<HashMap<String, Map<String, Value>>>> = Lazy::new(Default::default);

fn new_id() -> String {
    format!("job{}", COUNTER.fetch_add(1, Ordering::SeqCst) + 1)
}
fn take_early(id: &str) -> bool {
    CANCELLED_EARLY.lock().unwrap().remove(id)
}
fn size_of(f: &Path) -> Value {
    std::fs::metadata(f).map(|m| json!(m.len())).unwrap_or(Value::Null)
}

enum Fail {
    Cancelled,
    Msg(String),
}
impl From<String> for Fail {
    fn from(s: String) -> Self {
        Fail::Msg(s)
    }
}

/* ---------- Following jobs: stats, notifications, progress ---------- */

pub fn track_job(p: &Value) {
    let id = s(p, "id");
    let (prev_status, cur) = {
        let mut info = JOB_INFO.lock().unwrap();
        let entry = info.entry(id.clone()).or_default();
        let prev = js_str(entry.get("status"));
        for (k, v) in p.as_object().into_iter().flatten() {
            entry.insert(k.clone(), v.clone());
        }
        (prev, entry.clone())
    };
    if let Some(f) = p.get("file").and_then(|f| f.as_str()) {
        allow_file(Path::new(f));
    }
    let status = s(p, "status");
    if status == "done" && prev_status != "done" {
        notify_done(&cur);
        count_stats(&cur);
        crate::media::remember(&cur);
    }
    if ["done", "error", "cancelled"].contains(&status.as_str()) {
        JOB_INFO.lock().unwrap().remove(&id);
    }
    update_progress_bar();
}

pub fn active_jobs() -> Vec<Map<String, Value>> {
    JOB_INFO
        .lock()
        .unwrap()
        .values()
        .filter(|j| ["preparing", "running", "processing", "queued", "paused"].contains(&js_str(j.get("status")).as_str()))
        .cloned()
        .collect()
}

fn update_progress_bar() {
    crate::shell::update_tray();
    #[cfg(mobile)]
    crate::shell::keep_working();
    let active: Vec<f64> = JOB_INFO
        .lock()
        .unwrap()
        .values()
        .filter(|j| ["preparing", "running", "processing"].contains(&js_str(j.get("status")).as_str()))
        .map(|j| j.get("percent").and_then(|p| p.as_f64()).unwrap_or(0.0))
        .collect();
    let value = if active.is_empty() { None } else { Some(active.iter().sum::<f64>() / active.len() as f64 / 100.0) };
    crate::shell::set_progress(value);
}

fn notify_done(j: &Map<String, Value>) {
    if setting("notify") == false || crate::shell::window_focused() {
        return;
    }
    let title = if js_str(j.get("kind")) == "convert" { "Conversion terminée" } else { "Téléchargement terminé" };
    let body = j
        .get("file")
        .and_then(|f| f.as_str())
        .and_then(|f| Path::new(f).file_name().map(|n| n.to_string_lossy().to_string()))
        .unwrap_or_else(|| js_str(j.get("title")));
    crate::shell::notify(&crate::i18n::t(title), &body);
}

fn base_stats() -> Map<String, Value> {
    let mut st: Map<String, Value> = json!({ "downloads": 0, "conversions": 0, "bytes": 0, "formats": {}, "since": now_ms() }).as_object().cloned().unwrap();
    if let Value::Object(cur) = setting("myStats") {
        for (k, v) in cur {
            st.insert(k, v);
        }
    }
    st
}
fn bump(st: &mut Map<String, Value>, key: &str, n: i64) {
    let v = st.get(key).and_then(|v| v.as_i64()).unwrap_or(0) + n;
    st.insert(key.into(), json!(v));
}
/// Different days Konvert was used, for the « Fidèle » achievement and the streak: a bit more than a year
const MAX_DAYS: usize = 370;
fn mark_day(st: &mut Map<String, Value>) {
    let d = chrono::Local::now().format("%Y-%m-%d").to_string();
    let mut days: Vec<Value> = st.get("days").and_then(|d| d.as_array()).cloned().unwrap_or_default();
    if !days.iter().any(|x| x == d.as_str()) {
        days.push(json!(d));
        let n = days.len();
        if n > MAX_DAYS {
            days.drain(0..n - MAX_DAYS);
        }
    }
    st.insert("days".into(), Value::Array(days));
}
fn save_stats(st: Map<String, Value>) -> Value {
    let v = Value::Object(st);
    set_setting("myStats", v.clone());
    save_settings();
    emit("stats", v.clone());
    v
}

fn count_stats(j: &Map<String, Value>) {
    let mut st = base_stats();
    let file = js_str(j.get("file"));
    let fmt = {
        let f = js_str(j.get("format"));
        if f.is_empty() { crate::util::ext_of(Path::new(&file)) } else { f.to_lowercase() }
    };
    let n = js_int(j.get("count")).unwrap_or(1).max(1);
    if js_str(j.get("kind")) == "convert" {
        bump(&mut st, "conversions", 1);
        // A converted photo (not a video turned into a picture)
        let input = j.get("source").map(|s| js_str(s.get("input"))).unwrap_or_default();
        if media_kind(Path::new(&input)) == Some("image") && !input.to_lowercase().ends_with(".gif") {
            bump(&mut st, "photos", 1);
        }
    } else {
        bump(&mut st, "downloads", n);
        if n > 1 {
            bump(&mut st, "playlists", 1);
        }
        if chrono::Local::now().format("%H").to_string().parse::<u32>().unwrap_or(12) < 5 {
            bump(&mut st, "night", 1);
        }
    }
    if fmt == "gif" {
        bump(&mut st, "gifs", 1);
    }
    if ["mp3", "m4a", "opus", "ogg", "flac", "wav", "aac"].contains(&fmt.as_str()) {
        bump(&mut st, "sounds", n);
    }
    bump(&mut st, "bytes", j.get("size").and_then(|v| v.as_i64()).unwrap_or(0));
    if !fmt.is_empty() {
        let mut f = st.get("formats").and_then(|f| f.as_object()).cloned().unwrap_or_default();
        let c = f.get(&fmt).and_then(|v| v.as_i64()).unwrap_or(0) + 1;
        f.insert(fmt, json!(c));
        st.insert("formats".into(), Value::Object(f));
    }
    mark_day(&mut st);
    save_stats(st);
}

/// Small counters sent by the interface (favourites, outfits, sharing…)
pub fn stats_bump(key: &str) -> Value {
    if !["keeps", "favs", "outfits", "shares", "day"].contains(&key) {
        return setting("myStats");
    }
    let mut st = base_stats();
    if key != "day" {
        bump(&mut st, key, 1);
    }
    mark_day(&mut st);
    save_stats(st)
}

/// What my other devices did: added to the counters, never taken away
pub fn stats_add(more: &Value) -> Value {
    let mut st = base_stats();
    for (k, v) in more.as_object().into_iter().flatten() {
        if let Some(n) = v.as_f64().filter(|n| *n > 0.0 && *n < 1e15) {
            bump(&mut st, k, n as i64);
        }
    }
    let mut f = st.get("formats").and_then(|f| f.as_object()).cloned().unwrap_or_default();
    for (k, v) in more["formats"].as_object().into_iter().flatten().filter(|(k, _)| k.len() <= 5) {
        bump(&mut f, k, v.as_i64().unwrap_or(0).max(0));
    }
    st.insert("formats".into(), Value::Object(f));
    let mut days: Vec<String> = st.get("days").and_then(|d| d.as_array()).into_iter().flatten().chain(more["days"].as_array().into_iter().flatten()).filter_map(|d| d.as_str().map(String::from)).collect();
    days.sort();
    days.dedup();
    let skip = days.len().saturating_sub(MAX_DAYS);
    st.insert("days".into(), json!(days[skip..]));
    save_stats(st)
}

/* ---------- Queue: a few downloads at a time, the others wait ---------- */

fn max_parallel() -> usize {
    js_int(Some(&setting("parallel"))).unwrap_or(2).clamp(1, 5) as usize
}
async fn take_slot(id: &str) {
    let rx = {
        let mut running = RUNNING.lock().unwrap();
        if *running < max_parallel() {
            *running += 1;
            return;
        }
        let (tx, rx) = oneshot::channel();
        WAITING.lock().unwrap().push_back((id.to_string(), tx));
        rx
    };
    emit("job", json!({ "id": id, "status": "queued" }));
    let _ = rx.await;
}
fn free_slot() {
    let mut running = RUNNING.lock().unwrap();
    *running = running.saturating_sub(1);
    let mut waiting = WAITING.lock().unwrap();
    while *running < max_parallel() {
        let Some((_, tx)) = waiting.pop_front() else { break };
        *running += 1;
        let _ = tx.send(());
    }
}

/* ---------- Pause, resume, cancel ---------- */

pub fn pause(id: &str) {
    let mut jobs = JOBS.lock().unwrap();
    if let Some(c) = jobs.get_mut(id) {
        if !c.cancelled {
            c.paused = true;
            if let Some(pid) = c.pid {
                kill_tree(pid);
            }
        }
    }
}
pub fn resume(id: &str) {
    if let Some(tx) = RESUMERS.lock().unwrap().remove(id) {
        let _ = tx.send(true);
    }
}
pub fn cancel(id: &str) {
    // Paused or waiting in the queue: cancelled right away
    if let Some(tx) = RESUMERS.lock().unwrap().remove(id) {
        let _ = tx.send(false);
        return;
    }
    let queued = {
        let mut waiting = WAITING.lock().unwrap();
        waiting.iter().position(|(w, _)| w == id).and_then(|i| waiting.remove(i))
    };
    if let Some((_, tx)) = queued {
        CANCELLED_EARLY.lock().unwrap().insert(id.to_string());
        *RUNNING.lock().unwrap() += 1;
        let _ = tx.send(());
        return;
    }
    let mut jobs = JOBS.lock().unwrap();
    if let Some(c) = jobs.get_mut(id) {
        c.cancelled = true;
        if let Some(pid) = c.pid {
            kill_tree(pid);
        }
    } else {
        // Still getting ready (installing the engine): cancelled now
        CANCELLED_EARLY.lock().unwrap().insert(id.to_string());
        emit("job", json!({ "id": id, "status": "cancelled" }));
    }
}
pub fn kill_all() {
    for c in JOBS.lock().unwrap().values() {
        if let Some(pid) = c.pid {
            kill_tree(pid);
        }
    }
}

/// Reads a stream line by line (\n or \r), whatever its encoding
async fn each_line<R: AsyncRead + Unpin>(r: R, mut f: impl FnMut(String)) {
    let mut reader = BufReader::new(r);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                for part in String::from_utf8_lossy(&buf).split(['\r', '\n']) {
                    if !part.is_empty() {
                        f(part.to_string());
                    }
                }
            }
        }
    }
}

/* ---------- Conversion of local files (ffmpeg) ---------- */

/// A temporary folder, removed when it is no longer needed
struct Tidy(Option<PathBuf>);
impl Drop for Tidy {
    fn drop(&mut self) {
        if let Some(d) = &self.0 {
            let _ = std::fs::remove_dir_all(d);
        }
    }
}

/// Runs ffmpeg for a job and follows its progress. Removes the output on failure or cancel.
async fn run_ffmpeg(id: &str, o: &Value, output: &Path, ctx: &str) -> Result<PathBuf, Fail> {
    let input = PathBuf::from(s(o, "input"));
    // ffmpeg also understands addresses (http:, concat:…): only real files of this computer here
    for f in ["input", "cover", "burnFile"].map(|k| s(o, k)).iter().filter(|f| !f.is_empty()) {
        if !Path::new(f).is_absolute() || !Path::new(f).is_file() {
            return Err(Fail::Msg("Fichier introuvable".into()));
        }
        if crate::guard::is_playlist(Path::new(f)) {
            return Err(Fail::Msg("Ce fichier n’est pas une vidéo ni un son : c’est une liste qui renvoie vers d’autres fichiers.".into()));
        }
    }
    let (src, svt) = tokio::join!(tools::probe(&input), tools::has_svtav1());
    if take_early(id) {
        return Err(Fail::Cancelled);
    }
    let format = s(o, "format");
    match formats::kind(&format) {
        Some("audio") if src.acodec.is_none() => return Err(Fail::Msg("Ce fichier n’a pas de son".into())),
        Some("video") if src.vcodec.is_none() => return Err(Fail::Msg("Ce fichier ne contient que du son. Choisis un format audio.".into())),
        _ => {}
    }
    // Subtitles drawn on the picture: put in a folder of their own first
    let mut o = o.clone();
    let mut subs_dir = None;
    if truthy(o.get("burn")) && src.vcodec.is_some() && !src.still {
        let file = s(&o, "burnFile");
        let own = file.is_empty();
        let shift = crate::convert_args::parse_time(o.get(if ctx == "dl" { "burnFrom" } else { "start" })).unwrap_or(0.0);
        subs_dir = crate::extras::subtitle_folder(if own { &input } else { Path::new(&file) }, own, shift).await;
        if subs_dir.is_none() {
            if ctx == "cv" {
                return Err(Fail::Msg(if own { "Cette vidéo ne contient pas de sous-titres. Choisis un fichier .srt." } else { "Ce fichier de sous-titres n’a pas pu être lu" }.into()));
            }
            o["burn"] = json!(false);
        }
    } else {
        o["burn"] = json!(false);
    }
    let o = &o;
    let _tidy = Tidy(subs_dir.clone());
    // MP4 and MKV normally arrive as they are: the only step left is the subtitles, in H.264
    let as_arrived = ctx == "dl" && DIRECT.contains(&format.as_str());
    let mut o = o.clone();
    if as_arrived {
        o["options"] = json!({ "codec": "h264" });
    }
    let o = &o;
    let built = build_convert_args(o, &output.to_string_lossy(), &src, svt, if as_arrived { "cv" } else { ctx })?;
    let mut cmd = tools::command(&ffmpeg());
    if let Some(d) = &subs_dir {
        cmd.current_dir(d);
    }
    let mut child = cmd
        .args(&built.args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| Fail::Msg(e.to_string()))?;
    JOBS.lock().unwrap().insert(id.to_string(), Ctl { pid: child.id(), ..Default::default() });
    let stderr_text = std::sync::Arc::new(Mutex::new(String::new()));
    let duration = std::sync::Arc::new(Mutex::new(None::<f64>));
    let err_task = {
        let (st, du) = (stderr_text.clone(), duration.clone());
        let pipe = child.stderr.take().unwrap();
        let (start, end, tempo) = (built.start, built.end, built.tempo);
        tokio::spawn(async move {
            each_line(pipe, |line| {
                let mut t = st.lock().unwrap();
                t.push_str(&line);
                t.push('\n');
                if t.len() > 8000 {
                    let cut = t.len() - 8000;
                    let cut = (cut..t.len()).find(|i| t.is_char_boundary(*i)).unwrap_or(t.len());
                    t.drain(..cut);
                }
                let mut d = du.lock().unwrap();
                if d.is_none() {
                    if let Some(mut x) = duration_of(&t) {
                        if let Some(e) = end.filter(|e| *e != 0.0) {
                            x = x.min(e);
                        }
                        if let Some(s) = start.filter(|s| *s != 0.0) {
                            x = (x - s).max(0.01);
                        }
                        *d = Some(x / if tempo != 0.0 { tempo } else { 1.0 });
                    }
                }
            })
            .await
        })
    };
    let out_task = {
        let du = duration.clone();
        let pipe = child.stdout.take().unwrap();
        let (id, status) = (id.to_string(), if ctx == "dl" { "processing" } else { "running" });
        tokio::spawn(async move {
            let mut last = 0i64;
            each_line(pipe, |line| {
                if let Some(us) = line.strip_prefix("out_time_us=").and_then(|v| v.trim().parse::<f64>().ok()) {
                    let d = *du.lock().unwrap();
                    if let Some(d) = d {
                        if now_ms() - last > 120 {
                            last = now_ms();
                            emit("job", json!({ "id": id, "status": status, "speed": "", "eta": "", "percent": (us / 1e6 / d * 100.0).min(99.5) }));
                        }
                    }
                }
            })
            .await
        })
    };
    let status = child.wait().await;
    let _ = tokio::join!(err_task, out_task);
    let ctl = JOBS.lock().unwrap().remove(id).unwrap_or_default();
    let fail = |e: Fail| {
        let _ = std::fs::remove_file(output);
        Err(e)
    };
    if ctl.cancelled {
        return fail(Fail::Cancelled);
    }
    match status {
        Ok(s) if s.success() => Ok(output.to_path_buf()),
        Ok(_) => {
            let msg = if o.get("options").map(|op| js_str(op.get("codec"))) == Some("copy".into()) {
                format!("Le contenu de ce fichier ne va pas dans un .{format}. Choisis un autre « Type d’image ».")
            } else {
                last_error_line(&stderr_text.lock().unwrap())
            };
            fail(Fail::Msg(msg))
        }
        Err(e) => fail(Fail::Msg(e.to_string())),
    }
}

pub fn start_convert(o: Value) -> String {
    let id = new_id();
    let input = PathBuf::from(s(&o, "input"));
    let base = {
        let b = clean_name(&s(&o, "filename"));
        if b.is_empty() { input.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default() } else { b }
    };
    allow_file(&input);
    let format = s(&o, "format");
    emit("job", json!({ "id": id, "kind": "convert", "status": "running", "title": input.file_name().map(|n| n.to_string_lossy().to_string()), "format": format, "percent": 0, "source": o }));
    let jid = id.clone();
    tauri::async_runtime::spawn(async move {
        let id = jid;
        let mut output: Option<PathBuf> = None;
        let r: Result<PathBuf, Fail> = async {
            if formats::get(&format).is_none() {
                return Err(Fail::Msg(format!("Format non pris en charge : {format}")));
            }
            let dir = if setting("convertNextToSource") != false && !cfg!(target_os = "android") && o["phone"] != true { input.parent().map(Path::to_path_buf).unwrap_or_else(output_dir) } else { output_dir() };
            std::fs::create_dir_all(&dir).map_err(|e| Fail::Msg(e.to_string()))?;
            let out = {
                let mut reserved = RESERVED.lock().unwrap();
                let out = unique_path(&dir, &base, &format, &reserved);
                reserved.insert(out.clone());
                out
            };
            output = Some(out.clone());
            run_ffmpeg(&id, &o, &out, "cv").await
        }
        .await;
        match r {
            Ok(out) => emit("job", json!({ "id": id, "status": "done", "percent": 100, "file": out.to_string_lossy(), "size": size_of(&out), "inputSize": size_of(&input) })),
            Err(Fail::Cancelled) => emit("job", json!({ "id": id, "status": "cancelled" })),
            Err(Fail::Msg(m)) => emit("job", json!({ "id": id, "status": "error", "error": m })),
        }
        if let Some(out) = output {
            RESERVED.lock().unwrap().remove(&out);
        }
        if o["phone"] == true {
            crate::transfer::passed(&input);
        }
    });
    id
}

/* ---------- Downloading from a link ---------- */

// MP4 and MKV come straight out of the download. The other formats are downloaded in the
// site's best quality, then formatted by Konvert with the chosen settings.
const DIRECT: &[&str] = &["mp4", "mkv"];
const BURN_LANGS: &[&str] = &["fr", "en", "de", "es"];

fn wants_chapters(o: &Value) -> bool {
    truthy(o.get("chapters")) && !truthy(o.get("playlist"))
}
/// Work of our own on the downloaded file, before it reaches its folder
fn reworks(o: &Value) -> bool {
    wants_chapters(o) || truthy(o.get("sponsors"))
}
/// Language of the subtitles to draw on the picture
fn burn_lang(o: &Value) -> Option<String> {
    let l = s(o, "burnLang");
    (BURN_LANGS.contains(&l.as_str()) && formats::kind(&s(o, "format")) == Some("video") && !wants_chapters(o)).then_some(l)
}

fn name_template() -> &'static str {
    match setting_str("nameTemplate").as_str() {
        "title" => "%(title).150B",
        "artist-title" => "%(artist,uploader|Inconnu).60B - %(track,title).120B",
        "date-title" => "%(upload_date>%Y-%m-%d|)s %(title).150B",
        "channel-title" => "%(uploader|Inconnu).60B - %(title).120B",
        _ => "%(title).150B [%(id)s]",
    }
}

static ITEMS: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[0-9,\-]{1,2000}$").unwrap());
static RATE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\d+(\.\d+)?[KM]$").unwrap());
static PROCESSING: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[(ExtractAudio|Merger|VideoRemuxer|EmbedThumbnail|Metadata|FFmpeg)").unwrap());
static PROCESSING_ERR: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[(ExtractAudio|Merger|VideoRemuxer|EmbedThumbnail)").unwrap());

fn build_download_args(o: &Value, opt: &Map<String, Value>, dir: &Path) -> Vec<String> {
    let format = s(o, "format");
    let direct = DIRECT.contains(&format.as_str());
    let audio = formats::kind(&format) == Some("audio");
    let playlist = truthy(o.get("playlist"));
    let filename = clean_name(&s(o, "filename"));
    let g = |k: &str| js_str(opt.get(k));
    let mut a: Vec<String> = vec![
        // Nothing from outside Konvert changes what yt-dlp does: no settings file, no added code
        "--ignore-config", "--no-plugin-dirs",
        "--newline", "--progress", "--no-simulate", "--no-mtime",
        "--progress-template", "download:PROG|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress.filename)s",
        "--print", "before_dl:META|%(title)s|%(thumbnail)s|%(artist,uploader)s",
    ]
    .into_iter()
    .map(String::from)
    .collect();
    // What is needed to take out sponsored parts and to split by chapter, once downloaded
    if reworks(o) {
        a.extend(["--print".into(), "after_move:INFO|%(extractor_key)s|%(id)s|%(duration)s|%(chapters)j".into()]);
    }
    a.extend(["--print".into(), "after_move:FILE|%(filepath)s".into()]);
    a.extend(["--ffmpeg-location".into(), ffmpeg().to_string_lossy().to_string()]);
    a.extend(js_runtime_args());
    a.extend(["-P".into(), dir.to_string_lossy().to_string(), "-o".into()]);
    a.push(if playlist {
        format!("%(playlist_title|)s/{}.%(ext)s", name_template())
    } else if !filename.is_empty() {
        format!("{}.%(ext)s", filename.replace('%', "%%"))
    } else {
        format!("{}.%(ext)s", name_template())
    });
    a.push(if playlist { "--yes-playlist" } else { "--no-playlist" }.into());
    let items = s(o, "playlistItems");
    if playlist && ITEMS.is_match(&items) {
        a.extend(["--playlist-items".into(), items]);
    }
    // Maximum speed chosen in the settings (for example 5M = 5 MB/s)
    let rate = setting_str("rateLimit");
    if RATE.is_match(&rate) {
        a.extend(["-r".into(), rate]);
    }
    let burn = burn_lang(o);
    if let Some(l) = &burn {
        a.extend(["--write-subs".into(), "--write-auto-subs".into(), "--sub-langs".into(), format!("{l},{l}-.*"), "--convert-subs".into(), "srt".into()]);
    }
    // Separate subtitles, as .srt next to the video
    if burn.is_none() && truthy(o.get("subsFile")) && formats::kind(&format) == Some("video") {
        a.extend(["--write-subs", "--write-auto-subs", "--sub-langs", "fr.*,en.*", "--convert-subs", "srt"].map(String::from));
    }
    let cookies = setting_str("cookiesBrowser");
    if !cookies.is_empty() {
        a.extend(["--cookies-from-browser".into(), cookies]);
    }
    let metadata = truthy(o.get("metadata"));
    if metadata {
        a.push("--embed-metadata".into());
    }
    // Keep only part of the video, for example 1:20 to 2:05
    let from = s(o, "clipStart").trim().to_string();
    let to = s(o, "clipEnd").trim().to_string();
    if !from.is_empty() || !to.is_empty() {
        a.extend([
            "--download-sections".into(),
            format!("*{}-{}", if from.is_empty() { "0" } else { &from }, if to.is_empty() { "inf" } else { &to }),
            "--force-keyframes-at-cuts".into(),
        ]);
    }
    if audio {
        // « Garder le son d'origine »: first ask the site for the wanted codec
        let codec = if g("bitrate") == "source" {
            match format.as_str() {
                "m4a" => "ba[acodec^=mp4a]/",
                "opus" => "ba[acodec=opus]/",
                _ => "",
            }
        } else {
            ""
        };
        a.extend(["-f".into(), format!("{codec}ba/b")]);
        if metadata && ["mp3", "m4a", "flac"].contains(&format.as_str()) {
            a.extend(["--write-thumbnail", "--convert-thumbnails", "jpg"].map(String::from));
        }
    } else {
        let no_wm = if truthy(o.get("noWatermark")) { "[format_note!*=?watermark]" } else { "" };
        a.extend(["-f".into(), if no_wm.is_empty() { "bv*+ba/b".into() } else { format!("bv*{no_wm}+ba/b{no_wm}/bv*+ba/b") }]);
        let mut sort: Vec<String> = vec![];
        let res = g("res");
        if !res.is_empty() && res != "best" {
            sort.push(format!("res:{res}"));
        }
        if g("fps") == "30" {
            sort.push("fps:30".into());
        }
        match format.as_str() {
            "mp4" => {
                if g("dlcodec") == "h264" {
                    sort.extend(["vcodec:h264".into(), "acodec:aac".into()]);
                }
                sort.push("ext:mp4:m4a".into());
            }
            "mov" => {
                if !g("codec").starts_with("prores") {
                    sort.push(format!("vcodec:{}", g("codec")));
                }
                sort.push("acodec:aac".into());
            }
            "webm" => sort.extend([format!("vcodec:{}", g("codec")), "acodec:opus".into()]),
            _ => {}
        }
        if !sort.is_empty() {
            a.extend(["-S".into(), sort.join(",")]);
        }
        let boxf = if direct { format.clone() } else { "mkv".into() };
        a.extend(["--merge-output-format".into(), boxf.clone()]);
        if direct {
            a.extend(["--remux-video".into(), boxf]);
        }
        let subs = g("subs");
        if !subs.is_empty() && subs != "none" && burn.is_none() {
            let langs = if subs == "all" { "all,-live_chat".to_string() } else { subs.split(',').map(|l| format!("{l}.*")).collect::<Vec<_>>().join(",") };
            a.extend(["--write-subs".into(), "--sub-langs".into(), langs, "--embed-subs".into(), "--compat-options".into(), "no-keep-subs".into()]);
        }
        if metadata && format == "mp4" {
            a.push("--embed-thumbnail".into());
        }
    }
    a.extend(["--".into(), s(o, "url")]);
    a
}

fn friendly_error(msg: String) -> String {
    let low = msg.to_lowercase();
    // The answers of our own filter (netguard.rs), and of a computer without Internet
    if low.contains("403 forbidden") && low.contains("tunnel connection failed") {
        return "Ce lien mène vers un appareil de ton réseau privé : Konvert ne l’ouvre pas.".into();
    }
    if ["502 bad gateway", "getaddrinfo", "failed to resolve", "name or service not known", "nodename nor servname", "network is unreachable"].iter().any(|k| low.contains(k)) {
        return "Impossible de joindre ce site. Vérifie ta connexion et le lien, puis réessaie.".into();
    }
    if ["login", "cookies", "sign in", "private", "rate-limit"].iter().any(|k| low.contains(k)) {
        return format!("{msg} — Astuce : dans Réglages, active « Utiliser les cookies du navigateur » (connecté au site).");
    }
    if low.contains("unsupported url") {
        return "Ce lien n’est pas pris en charge.".into();
    }
    msg
}

/// Formats a downloaded file, in the downloads folder
async fn finish_download(id: &str, o: &Value, file: &Path, staging: &Path) -> Result<PathBuf, Fail> {
    let rel = file.strip_prefix(staging).map_err(|_| Fail::Msg("Fichier téléchargé introuvable".into()))?.to_path_buf();
    let name = rel.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let out_dir = output_dir().join(rel.parent().unwrap_or(Path::new("")));
    std::fs::create_dir_all(&out_dir).map_err(|e| Fail::Msg(e.to_string()))?;
    let format = s(o, "format");
    let output = unique_path(&out_dir, &name, &format, &HashSet::new());
    let folder = file.parent().unwrap_or(staging);
    let cover = folder.join(format!("{name}.jpg"));
    let burn = burn_lang(o).and_then(|l| {
        let mut all: Vec<PathBuf> = std::fs::read_dir(folder).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| {
            let f = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            f.starts_with(&name) && f.ends_with(".srt")
        }).collect();
        // The exact language first, then its variants
        all.sort_by_key(|p| (!p.to_string_lossy().ends_with(&format!(".{l}.srt")), p.clone()));
        all.into_iter().next()
    });
    if burn_lang(o).is_some() && burn.is_none() {
        emit("job", json!({ "id": id, "note": "Pas de sous-titres dans cette langue : la vidéo arrive sans" }));
    }
    let job = json!({
        "burn": burn.is_some(), "burnFile": burn.as_ref().map(|p| p.to_string_lossy().to_string()), "burnFrom": s(o, "clipStart"),
        "input": file.to_string_lossy(),
        "format": format,
        "options": o.get("options"),
        "cover": if truthy(o.get("metadata")) && cover.exists() { json!(cover.to_string_lossy()) } else { Value::Null },
    });
    if burn.is_none() && DIRECT.contains(&format.as_str()) {
        move_file(file, &output)?;
    } else {
        run_ffmpeg(id, &job, &output, "dl").await?;
    }
    if burn.is_some() {
        return Ok(output);
    }
    // .srt subtitles asked separately: put next to the video, with the same name
    let out_name = output.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    for e in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let f = e.file_name().to_string_lossy().to_string();
        if f.starts_with(&name) && f.ends_with(".srt") {
            let lang = &f[name.len()..f.len() - 4];
            let _ = std::fs::copy(e.path(), out_dir.join(format!("{out_name}{lang}.srt")));
        }
    }
    Ok(output)
}

fn move_file(from: &Path, to: &Path) -> Result<(), Fail> {
    std::fs::rename(from, to).or_else(|_| std::fs::copy(from, to).map(|_| ())).map_err(|e| Fail::Msg(e.to_string()))
}

fn stem_of(f: &Path) -> String {
    f.file_stem().map(|x| x.to_string_lossy().to_string()).unwrap_or_default()
}

/// Sponsored parts of a downloaded file, in its own time (a passage chosen by the user shifts it)
async fn sponsored(id: &str, o: &Value, info: &crate::extras::Info, from: f64, length: f64) -> Vec<crate::extras::Range> {
    if !truthy(o.get("sponsors")) {
        return vec![];
    }
    let note = |t: &str| emit("job", json!({ "id": id, "note": t }));
    if info.site != "Youtube" {
        note("La coupe des sponsors ne marche que sur YouTube");
        return vec![];
    }
    match crate::extras::sponsors(&info.id).await {
        Ok(l) => {
            let l = crate::extras::tidy_ranges(l.into_iter().map(|(a, b)| (a - from, b - from)).filter(|r| r.1 > 0.0).collect(), length);
            note(if l.is_empty() { "Aucun passage sponsorisé signalé sur cette vidéo" } else { "Passages sponsorisés enlevés" });
            l
        }
        Err(_) => {
            note("Les passages sponsorisés n’ont pas pu être vérifiés : la vidéo est entière");
            vec![]
        }
    }
}

/// The chapters of a video, each in its own file, in a folder of the downloads
async fn finish_chapters(id: &str, o: &Value, whole: &Path, parts: &[(String, Vec<crate::extras::Range>)]) -> Result<PathBuf, Fail> {
    let format = s(o, "format");
    let folder = stem_of(whole);
    let mut dir = output_dir().join(&folder);
    let mut n = 1;
    while dir.exists() {
        n += 1;
        dir = output_dir().join(format!("{folder} ({n})"));
    }
    std::fs::create_dir_all(&dir).map_err(|e| Fail::Msg(e.to_string()))?;
    let cover = whole.with_extension("jpg");
    let ext = crate::util::ext_of(whole);
    let mut first = None;
    for (i, (title, ranges)) in parts.iter().enumerate() {
        if take_early(id) {
            return Err(Fail::Cancelled);
        }
        emit("job", json!({ "id": id, "status": "processing", "percent": 0, "item": i + 1 }));
        let piece = whole.with_file_name(format!("konvert-chapter-{}.{ext}", i + 1));
        crate::extras::cut(whole, ranges, &piece).await?;
        let name = clean_name(title);
        let out = unique_path(&dir, &format!("{:02} - {}", i + 1, if name.is_empty() { folder.as_str() } else { name.as_str() }), &format, &HashSet::new());
        if DIRECT.contains(&format.as_str()) {
            move_file(&piece, &out)?;
        } else {
            let job = json!({
                "input": piece.to_string_lossy(), "format": format, "options": o.get("options"), "title": title, "track": i + 1,
                "cover": if truthy(o.get("metadata")) && cover.exists() { json!(cover.to_string_lossy()) } else { Value::Null },
            });
            run_ffmpeg(id, &job, &out, "dl").await?;
        }
        let _ = std::fs::remove_file(&piece);
        allow_file(&out);
        first.get_or_insert(out);
    }
    first.ok_or_else(|| Fail::Msg("Le site n’a renvoyé aucun fichier".into()))
}

/// A site chooses the title, and a title can imitate our own markers: only a real file of the
/// download folder counts
fn inside(dir: &Path, file: &str) -> bool {
    match (dir.canonicalize(), Path::new(file).canonicalize()) {
        (Ok(d), Ok(f)) => f.starts_with(d) && f.is_file(),
        _ => false,
    }
}

pub fn start_download(o: Value) -> String {
    let id = new_id();
    let format = s(&o, "format");
    emit("job", json!({ "id": id, "kind": "download", "status": "preparing", "title": s(&o, "url"), "format": format, "source": o }));
    let jid = id.clone();
    tauri::async_runtime::spawn(async move { download_task(jid, o).await });
    id
}

async fn download_task(id: String, o: Value) {
    let send = |p: Value| emit("job", p);
    // « remote »: the link comes from the phone, not from this keyboard
    let link = match crate::netguard::check(&s(&o, "url"), !truthy(o.get("remote"))) {
        Ok(l) => l,
        Err(e) => return send(json!({ "id": id, "status": "error", "error": e })),
    };
    if let Err(e) = tools::ensure_ytdlp().await {
        return send(json!({ "id": id, "status": "error", "error": e }));
    }
    if take_early(&id) {
        return;
    }
    let format = s(&o, "format");
    if formats::get(&format).is_none() || formats::cv_only(&format) {
        return send(json!({ "id": id, "status": "error", "error": format!("Format non pris en charge : {format}") }));
    }
    // Chapters and burnt subtitles need a step after the download
    let direct = DIRECT.contains(&format.as_str()) && !reworks(&o) && burn_lang(&o).is_none();
    let opt = formats::clean(&format, "dl", o.get("options"));
    let dir = match std::fs::create_dir_all(output_dir()).map(|_| {
        if direct { output_dir() } else { std::env::temp_dir().join(format!("konvert-{}", uuid::Uuid::new_v4())) }
    }) {
        Ok(d) => d,
        Err(e) => return send(json!({ "id": id, "status": "error", "error": format!("Le dossier des téléchargements est inaccessible : {e}") })),
    };
    if !direct {
        let _ = std::fs::create_dir_all(&dir);
    }
    let cleanup = || {
        if !direct {
            let _ = std::fs::remove_dir_all(&dir);
        }
    };
    let playlist = truthy(o.get("playlist"));
    let downloaded = std::sync::Arc::new(Mutex::new(Vec::<String>::new()));
    let last_file = std::sync::Arc::new(Mutex::new(None::<String>));
    let infos = std::sync::Arc::new(Mutex::new(HashMap::<String, crate::extras::Info>::new()));

    // Runs (or reruns after a pause) yt-dlp: the parts already received are resumed
    loop {
        take_slot(&id).await;
        if take_early(&id) {
            free_slot();
            cleanup();
            return send(json!({ "id": id, "status": "cancelled" }));
        }
        let relay = match crate::netguard::Relay::start(&link).await {
            Ok(r) => r,
            Err(e) => {
                free_slot();
                cleanup();
                return send(json!({ "id": id, "status": "error", "error": e }));
            }
        };
        let spawned = ytdlp_command().args(relay.args()).args(build_download_args(&o, &opt, &dir)).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn();
        let mut child = match spawned {
            Ok(c) => c,
            Err(e) => {
                free_slot();
                cleanup();
                return send(json!({ "id": id, "status": "error", "error": e.to_string() }));
            }
        };
        JOBS.lock().unwrap().insert(id.clone(), Ctl { pid: child.id(), ..Default::default() });
        send(json!({ "id": id, "status": "running", "percent": 0 }));
        let stderr = std::sync::Arc::new(Mutex::new(String::new()));
        let out_task = {
            let (id, downloaded, last_file, infos, dir) = (id.clone(), downloaded.clone(), last_file.clone(), infos.clone(), dir.clone());
            let mut info = None;
            let pipe = child.stdout.take().unwrap();
            tokio::spawn(async move {
                let (mut part, mut part_name, mut item) = (0, None::<String>, 0);
                each_line(pipe, |line| {
                    if let Some(rest) = line.strip_prefix("PROG|") {
                        let f: Vec<&str> = rest.splitn(4, '|').collect();
                        let pct = crate::util::js_float(Some(&json!(f.first().copied().unwrap_or("").trim())));
                        let name = f.get(3).copied().unwrap_or("").to_string();
                        if part_name.as_deref() != Some(name.as_str()) {
                            part_name = Some(name);
                            part += 1;
                        }
                        emit("job", json!({ "id": id, "status": "running", "percent": pct, "speed": f.get(1).unwrap_or(&"").trim(), "eta": f.get(2).unwrap_or(&"").trim(), "part": part, "item": item }));
                    } else if let Some(rest) = line.strip_prefix("META|") {
                        let f: Vec<&str> = rest.splitn(3, '|').collect();
                        item += 1;
                        part = 0;
                        part_name = None;
                        let thumb = f.get(1).copied().filter(|t| !t.is_empty() && *t != "NA");
                        let up = f.get(2).copied().filter(|t| *t != "NA").unwrap_or("");
                        emit("job", json!({ "id": id, "title": f.first().unwrap_or(&""), "thumbnail": thumb, "percent": 0, "item": item, "uploader": up }));
                    } else if let Some(rest) = line.strip_prefix("INFO|") {
                        info = Some(crate::extras::read_info(rest));
                    } else if let Some(file) = line.strip_prefix("FILE|").filter(|f| inside(&dir, f)) {
                        *last_file.lock().unwrap() = Some(file.to_string());
                        if let Some(i) = info.take() {
                            infos.lock().unwrap().insert(file.to_string(), i);
                        }
                        let mut d = downloaded.lock().unwrap();
                        if !d.iter().any(|x| x == file) {
                            d.push(file.to_string());
                        }
                        if direct {
                            emit("job", json!({ "id": id, "file": file }));
                        }
                    } else if PROCESSING.is_match(&line) {
                        emit("job", json!({ "id": id, "status": "processing", "percent": 0 }));
                    }
                })
                .await
            })
        };
        let err_task = {
            let (id, stderr) = (id.clone(), stderr.clone());
            let pipe = child.stderr.take().unwrap();
            tokio::spawn(async move {
                each_line(pipe, |line| {
                    if PROCESSING_ERR.is_match(&line) {
                        emit("job", json!({ "id": id, "status": "processing", "percent": 0 }));
                    }
                    let mut s = stderr.lock().unwrap();
                    // Only the end is shown
                    if s.len() > 256 * 1024 {
                        s.clear();
                    }
                    s.push_str(&line);
                    s.push('\n');
                })
                .await
            })
        };
        let status = child.wait().await;
        let _ = tokio::join!(out_task, err_task);
        drop(relay);
        let ctl = JOBS.lock().unwrap().remove(&id).unwrap_or_default();
        free_slot();
        if ctl.paused && !ctl.cancelled {
            let (tx, rx) = oneshot::channel();
            RESUMERS.lock().unwrap().insert(id.clone(), tx);
            send(json!({ "id": id, "status": "paused" }));
            if rx.await.unwrap_or(false) {
                send(json!({ "id": id, "status": "queued" }));
                continue;
            }
            cleanup();
            return send(json!({ "id": id, "status": "cancelled" }));
        }
        if ctl.cancelled {
            cleanup();
            return send(json!({ "id": id, "status": "cancelled" }));
        }
        let ok = status.map(|s| s.success()).unwrap_or(false);
        let files = downloaded.lock().unwrap().clone();
        if !ok && !(!files.is_empty() && !direct && playlist) {
            cleanup();
            return send(json!({ "id": id, "status": "error", "error": friendly_error(last_error_line(&stderr.lock().unwrap())) }));
        }
        if direct {
            let lf = last_file.lock().unwrap().clone();
            let size = lf.as_ref().map(|f| size_of(Path::new(f))).unwrap_or(Value::Null);
            return send(json!({ "id": id, "status": "done", "percent": 100, "file": lf, "size": size }));
        }
        let mut made = files.len();
        let r: Result<PathBuf, Fail> = async {
            if files.is_empty() {
                return Err(Fail::Msg("Le site n’a renvoyé aucun fichier".into()));
            }
            let mut out = PathBuf::new();
            for f in &files {
                emit("job", json!({ "id": id, "status": "processing", "percent": 0 }));
                let file = Path::new(f);
                if reworks(&o) {
                    let info = infos.lock().unwrap().get(f).cloned().unwrap_or_default();
                    let from = crate::convert_args::parse_time(o.get("clipStart")).unwrap_or(0.0);
                    let length = tools::probe(file).await.duration;
                    let cuts = sponsored(&id, &o, &info, from, length).await;
                    if wants_chapters(&o) {
                        let parts: Vec<_> = info
                            .chapters
                            .iter()
                            .map(|(a, b, t)| (t.clone(), crate::extras::kept((a - from).max(0.0), (b - from).min(length), &cuts)))
                            .filter(|p| !p.1.is_empty())
                            .collect();
                        if parts.len() > 1 {
                            made = parts.len();
                            return finish_chapters(&id, &o, file, &parts).await;
                        }
                        emit("job", json!({ "id": id, "note": "Cette vidéo n’a pas de chapitres : elle arrive en un seul fichier" }));
                    }
                    let left = crate::extras::kept(0.0, length, &cuts);
                    if !cuts.is_empty() && !left.is_empty() {
                        let short = file.with_file_name(format!("konvert-cut.{}", crate::util::ext_of(file)));
                        crate::extras::cut(file, &left, &short).await?;
                        std::fs::rename(&short, file).map_err(|e| Fail::Msg(e.to_string()))?;
                        // The subtitles next to it follow the cuts
                        let name = stem_of(file);
                        let full: Vec<_> = cuts.iter().map(|(a, b)| (a + from, b + from)).collect();
                        for e in std::fs::read_dir(file.parent().unwrap_or(&dir)).into_iter().flatten().flatten() {
                            let n = e.file_name().to_string_lossy().to_string();
                            if n.starts_with(&name) && n.ends_with(".srt") {
                                if let Ok(t) = std::fs::read_to_string(e.path()) {
                                    let _ = std::fs::write(e.path(), crate::extras::follow_cuts(&t, &full));
                                }
                            }
                        }
                    }
                }
                out = finish_download(&id, &o, file, &dir).await?;
            }
            Ok(out)
        }
        .await;
        match r {
            Ok(out) => send(json!({ "id": id, "status": "done", "percent": 100, "file": out.to_string_lossy(), "size": size_of(&out), "count": made })),
            Err(Fail::Cancelled) => send(json!({ "id": id, "status": "cancelled" })),
            Err(Fail::Msg(m)) => send(json!({ "id": id, "status": "error", "error": m })),
        }
        cleanup();
        return;
    }
}

/// List of the videos of a playlist, to choose which to download
pub async fn playlist_entries(url: String) -> Result<Value, String> {
    let link = crate::netguard::check(&url, true)?;
    tools::ensure_ytdlp().await?;
    let relay = crate::netguard::Relay::start(&link).await?;
    let mut args: Vec<String> = ["--ignore-config", "--no-plugin-dirs", "--flat-playlist", "--yes-playlist", "-J", "--playlist-end", "500"].map(String::from).to_vec();
    args.extend(js_runtime_args());
    let cookies = setting_str("cookiesBrowser");
    if !cookies.is_empty() {
        args.extend(["--cookies-from-browser".into(), cookies]);
    }
    args.extend(["--".into(), url]);
    let out = ytdlp_command().args(relay.args()).args(&args).output().await.map_err(|e| e.to_string())?;
    match serde_json::from_slice::<Value>(&out.stdout) {
        Ok(j) => {
            let entries: Vec<Value> = j["entries"]
                .as_array()
                .into_iter()
                .flatten()
                .enumerate()
                .map(|(i, e)| {
                    let title = e["title"].as_str().or(e["id"].as_str()).map(String::from).unwrap_or_else(|| format!("Vidéo {}", i + 1));
                    json!({ "n": i + 1, "title": title, "duration": e.get("duration").cloned().unwrap_or(Value::Null) })
                })
                .collect();
            Ok(json!({ "title": j["title"].as_str().unwrap_or(""), "entries": entries }))
        }
        Err(_) => Err(if out.status.success() { "Ce lien n’est pas une playlist".into() } else { friendly_error(last_error_line(&String::from_utf8_lossy(&out.stderr))) }),
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_are_clear() {
        let tunnel = |c: &str| friendly_error(format!("[generic] Unable to download webpage: <urlopen error Tunnel connection failed: {c}>"));
        assert!(tunnel("502 Bad Gateway").contains("Vérifie ta connexion"));
        assert!(tunnel("403 Forbidden").contains("réseau privé"));
        assert!(friendly_error("[x] HTTP Error 403: Forbidden".into()).contains("403"), "said by the site itself");
    }

    /// The real yt-dlp through the relay, on a site of this computer (nothing leaves it):
    /// KONVERT_DATA_DIR=… KONVERT_FFMPEG=… KONVERT_TEST_DIR=… KONVERT_TEST_URL=http://127.0.0.1:port cargo test --lib -- --ignored real_ytdlp
    /// The site gives /petit.mp4, and /loin redirects to the same file through « localhost »
    #[tokio::test]
    #[ignore]
    async fn real_ytdlp_stays_on_the_chosen_host() {
        assert!(crate::core::data("x").starts_with(std::env::var("KONVERT_DATA_DIR").unwrap()), "needs a data folder of its own");
        let site = std::env::var("KONVERT_TEST_URL").unwrap();
        let out = PathBuf::from(std::env::var("KONVERT_TEST_DIR").unwrap());
        set_setting("outputDir", json!(out.to_string_lossy()));
        for (id, path, remote, arrives) in [("ok", "petit.mp4", false, true), ("loin", "loin", false, false), ("tel", "petit.mp4", true, false), ("coupe", "petit.mp4", false, true)] {
            download_task(id.into(), json!({ "url": format!("{site}/{path}"), "format": "mp4", "remote": remote, "filename": format!("essai-{id}"), "clipStart": if id == "coupe" { "0:01" } else { "" } })).await;
            assert_eq!(out.join(format!("essai-{id}.mp4")).exists(), arrives, "{id}");
        }
    }

    /// Whole downloads with a stand-in yt-dlp, in a data folder of its own:
    /// KONVERT_DATA_DIR=… KONVERT_FFMPEG=… KONVERT_SPONSOR_URL=… cargo test --lib -- --ignored whole_downloads
    #[tokio::test]
    #[ignore]
    async fn whole_downloads() {
        let out = PathBuf::from(std::env::var("KONVERT_TEST_DIR").unwrap());
        assert!(crate::core::data("x").starts_with(std::env::var("KONVERT_DATA_DIR").unwrap()), "needs a data folder of its own");
        let cases = [
            ("split", json!({ "format": "mp4", "chapters": true })),
            ("split-mp3", json!({ "format": "mp3", "chapters": true, "sponsors": true, "options": { "bitrate": "192" } })),
            ("short", json!({ "format": "mp4", "sponsors": true, "subsFile": true })),
            ("burnt", json!({ "format": "mp4", "sponsors": true, "burnLang": "fr" })),
            ("burnt-gif", json!({ "format": "webm", "burnLang": "fr", "options": { "codec": "vp9" } })),
        ];
        for (name, mut o) in cases {
            let dir = out.join(name);
            set_setting("outputDir", json!(dir.to_string_lossy()));
            o["url"] = json!("https://example.invalid/clip-test");
            download_task(format!("t-{name}"), o).await;
            let info = JOB_INFO.lock().unwrap().get(&format!("t-{name}")).cloned();
            println!("{name}: {info:?}");
        }
    }
}
